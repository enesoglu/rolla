"""
TDK Sözlük Döküm ve Sorgulama Aracı (TDK Dictionary Extractor)
Pasaparola soru-cevap haznesi veri hazırlığı için geliştirilmiştir.

Özellikler:
1. sozluk.gov.tr/gts uç noktasından canlı sorgulama (SQLite önbellek + rate limiting).
2. TDK 12. Baskı offline veritabanı (v12.gts.sqlite3.db) üzerinden toplu döküm ve harf bölümleme.
3. Türkçe-farkında küçük harf dönüşümü (I->ı, İ->i, ç/c, ö/o ayrımı).
4. Harf bazlı JSONL çıktısı: {"madde": "...", "anlamlar": ["..."], "ozellikler": ["..."]}
5. Ğ, I, J harflerini kapsam dışı bırakarak harf derinlik istatistikleri üretimi.
"""

import argparse
import html
import json
import os
import re
import sqlite3
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter
from typing import Dict, List, Optional, Tuple

# Windows konsolunda UTF-8 çıktı desteğini sağla
if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
DATA_DIR = os.path.join(PROJECT_ROOT, "data")

TDK_SQLITE_URL = (
    "https://raw.githubusercontent.com/ogun/guncel-turkce-sozluk/master/sozluk/v12/v12.gts.sqlite3.db"
)
DEFAULT_DB_FILE = os.path.join(DATA_DIR, "v12.gts.sqlite3.db")
DEFAULT_CACHE_FILE = os.path.join(DATA_DIR, "tdk_api_cache.sqlite3")
DEFAULT_OUTPUT_DIR = os.path.join(DATA_DIR, "tdk_harfler")

# Pasaparola kapsamında hariç tutulacak harfler
EXCLUDED_LETTERS = {"ğ", "ı", "j"}

# Türkçe alfabesi sırası
TR_ALPHABET = [
    "a", "b", "c", "ç", "d", "e", "f", "g", "ğ", "h",
    "ı", "i", "j", "k", "l", "m", "n", "o", "ö", "p",
    "r", "s", "ş", "t", "u", "ü", "v", "y", "z"
]


def turkish_lower(text: str) -> str:
    """Türkçe büyük-küçük harf dönüşümünü doğru yapar (I -> ı, İ -> i)."""
    if not text:
        return ""
    trans = str.maketrans({"I": "ı", "İ": "i"})
    return text.translate(trans).lower()


def turkish_upper(text: str) -> str:
    """Türkçe küçük-büyük harf dönüşümünü doğru yapar (i -> İ, ı -> I)."""
    if not text:
        return ""
    trans = str.maketrans({"i": "İ", "ı": "I"})
    return text.translate(trans).upper()


def clean_text(raw: Optional[str]) -> str:
    """HTML etiketlerini, özel sembolleri ve fazla boşlukları temizler."""
    if not raw:
        return ""
    text = html.unescape(raw)
    text = re.sub(r"<[^>]+>", "", text)
    text = re.sub(r"[\u25ba\u25bc\u25b6\u25c0▪■►]", "", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


# =====================================================================
# 1. CANLI API İSTEMCİSİ (sozluk.gov.tr/gts + SQLite Cache + Rate Limit)
# =====================================================================
class TDKApiClient:
    def __init__(self, cache_file: str = DEFAULT_CACHE_FILE, min_interval_sec: float = 0.8):
        self.cache_file = cache_file
        self.min_interval = min_interval_sec
        self.last_request_time = 0.0
        self.base_url = "https://sozluk.gov.tr/gts"
        self._init_cache()

    def _init_cache(self):
        with sqlite3.connect(self.cache_file) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS api_cache (
                    word TEXT PRIMARY KEY,
                    raw_response TEXT,
                    status_code INTEGER,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            """)
            conn.commit()

    def _get_from_cache(self, word: str) -> Optional[Tuple[Optional[str], int]]:
        normalized = turkish_lower(word.strip())
        with sqlite3.connect(self.cache_file) as conn:
            cur = conn.cursor()
            cur.execute("SELECT raw_response, status_code FROM api_cache WHERE word = ?", (normalized,))
            row = cur.fetchone()
            if row:
                return row[0], row[1]
        return None

    def _save_to_cache(self, word: str, raw_response: Optional[str], status_code: int):
        normalized = turkish_lower(word.strip())
        with sqlite3.connect(self.cache_file) as conn:
            conn.execute(
                "INSERT OR REPLACE INTO api_cache (word, raw_response, status_code) VALUES (?, ?, ?)",
                (normalized, raw_response, status_code),
            )
            conn.commit()

    def fetch_word_raw(self, word: str) -> Tuple[Optional[str], int, bool]:
        """Kelimeyi çeker. (raw_json_str, status_code, from_cache_mi) döner."""
        word_norm = turkish_lower(word.strip())
        cached = self._get_from_cache(word_norm)
        if cached is not None:
            return cached[0], cached[1], True

        # Rate limiting
        elapsed = time.time() - self.last_request_time
        if elapsed < self.min_interval:
            time.sleep(self.min_interval - elapsed)

        encoded_word = urllib.parse.quote(word_norm)
        url = f"{self.base_url}?ara={encoded_word}"
        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Accept": "application/json, text/plain, */*",
        }

        req = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                status = resp.status
                body = resp.read().decode("utf-8", errors="replace")
                self.last_request_time = time.time()
                self._save_to_cache(word_norm, body, status)
                return body, status, False
        except urllib.error.HTTPError as e:
            self.last_request_time = time.time()
            self._save_to_cache(word_norm, None, e.code)
            return None, e.code, False
        except Exception as e:
            self.last_request_time = time.time()
            return None, -1, False

    def get_word_record(self, word: str) -> Optional[Dict]:
        """Kelimeyi çeker ve standart {madde, anlamlar[], ozellikler[]} nesnesine dönüştürür."""
        body, status, _ = self.fetch_word_raw(word)
        if not body or status != 200:
            return None

        try:
            data = json.loads(body)
            if not isinstance(data, list) or not data or "error" in data:
                return None

            entry = data[0]
            madde = clean_text(entry.get("madde", word))
            anlamlar = []
            ozellikler_set = set()

            for a in entry.get("anlamlarListe", []):
                anlam_str = clean_text(a.get("anlam"))
                if anlam_str:
                    anlamlar.append(anlam_str)
                for oz in a.get("ozelliklerListe", []):
                    oz_name = clean_text(oz.get("tam_adi"))
                    if oz_name:
                        ozellikler_set.add(oz_name)

            if not anlamlar:
                return None

            return {
                "madde": madde,
                "anlamlar": anlamlar,
                "ozellikler": sorted(list(ozellikler_set)),
            }
        except Exception:
            return None


# =====================================================================
# 2. ÇEVRİMDIŞI DÖKÜM VE BÖLÜMLEME (Offline TDK SQLite DB)
# =====================================================================
class TDKOfflineExtractor:
    def __init__(self, db_path: str = DEFAULT_DB_FILE):
        self.db_path = db_path

    def ensure_database(self):
        """Veritabanı mevcut değilse güvenilir açık kaynak depodan indirir."""
        if os.path.exists(self.db_path):
            return
        print(f"[*] TDK SQLite veritabanı bulunamadı, indiriliyor: {TDK_SQLITE_URL}")
        urllib.request.urlretrieve(TDK_SQLITE_URL, self.db_path)
        print(f"[+] İndirme tamamlandı: {self.db_path} ({os.path.getsize(self.db_path)} bayt)")

    def get_all_records(self, filter_single_word: bool = True, filter_special: bool = True) -> List[Dict]:
        """Tüm sözlük maddelerini anlamları ve özellikleri ile birlikte getirir."""
        self.ensure_database()
        conn = sqlite3.connect(self.db_path)
        cur = conn.cursor()

        # Anlam ve özellik haritasını önbelleğe alalım (hızlı join için)
        print("[*] Sözlük veritabanı okunuyor...")
        
        query = """
            SELECT 
                m.madde_id, 
                m.madde, 
                m.ozel_mi, 
                a.anlam_id, 
                a.anlam_sira, 
                a.anlam, 
                o.tam_adi
            FROM madde m
            LEFT JOIN anlam a ON m.madde_id = a.madde_id
            LEFT JOIN anlam_ozellik ao ON a.anlam_id = ao.anlam_id
            LEFT JOIN ozellik o ON ao.ozellik_id = o.ozellik_id
            ORDER BY m.madde_id, a.anlam_sira
        """
        cur.execute(query)

        records_by_id: Dict[int, Dict] = {}

        for mid, madde_raw, ozel_mi, aid, asira, anlam_raw, ozellik_raw in cur:
            if not madde_raw:
                continue

            madde_str = clean_text(madde_raw)
            # Noktalama ile başlayan deyim/şablonları filtrele (... durumunda olmak vb.)
            if madde_str.startswith((".", "-", "(", "\"", "'")):
                continue

            if filter_special and ozel_mi == 1:
                continue

            if filter_single_word and (" " in madde_str or not madde_str.isalpha()):
                continue

            if mid not in records_by_id:
                records_by_id[mid] = {
                    "madde": madde_str,
                    "anlamlar_dict": {},
                    "ozellikler_set": set(),
                }

            rec = records_by_id[mid]
            if aid and anlam_raw:
                anlam_clean = clean_text(anlam_raw)
                if anlam_clean:
                    rec["anlamlar_dict"][aid] = anlam_clean

            if ozellik_raw:
                oz_clean = clean_text(ozellik_raw)
                if oz_clean:
                    rec["ozellikler_set"].add(oz_clean)

        conn.close()

        final_records = []
        for mid, data in records_by_id.items():
            anlamlar = list(data["anlamlar_dict"].values())
            if not anlamlar:
                continue
            final_records.append({
                "madde": data["madde"],
                "anlamlar": anlamlar,
                "ozellikler": sorted(list(data["ozellikler_set"])),
            })

        print(f"[+] Toplam geçerli madde sayısı: {len(final_records)}")
        return final_records

    def partition_by_letter(
        self, records: List[Dict], output_dir: str = DEFAULT_OUTPUT_DIR
    ) -> Dict[str, List[Dict]]:
        """Kayıtları ilk harfe göre Türkçe kurallarına uygun olarak böler ve JSONL kaydeder."""
        os.makedirs(output_dir, exist_ok=True)
        partitioned: Dict[str, List[Dict]] = {char: [] for char in TR_ALPHABET}

        for rec in records:
            madde = rec["madde"]
            low = turkish_lower(madde)
            if not low:
                continue
            first_char = low[0]
            if first_char in partitioned:
                partitioned[first_char].append(rec)

        # JSONL dosyalarına yaz
        for char, items in partitioned.items():
            out_file = os.path.join(output_dir, f"{char}.jsonl")
            with open(out_file, "w", encoding="utf-8") as f:
                for item in items:
                    f.write(json.dumps(item, ensure_ascii=False) + "\n")

        return partitioned

    def print_statistics(self, partitioned: Dict[str, List[Dict]]):
        """Harf başına madde sayılarını ve en sığ 5 harfi yazdırır."""
        in_scope = {c: len(items) for c, items in partitioned.items() if c not in EXCLUDED_LETTERS}

        print("\n" + "=" * 62)
        print("TÜRKÇE SÖZLÜK HARF BAŞINA MADDE DAĞILIM TABLOSU")
        print("=" * 62)
        print(f"{'HARF':^6} | {'DURUM':^14} | {'MADDE SAYISI':^16} | {'ORAN (%)':^12}")
        print("-" * 62)

        total_in_scope = sum(in_scope.values())
        for char in TR_ALPHABET:
            count = len(partitioned.get(char, []))
            if char in EXCLUDED_LETTERS:
                durum = "KAPSAM DIŞI"
                pct = "-"
            else:
                durum = "KAPSAMDA"
                pct = f"{(count / total_in_scope * 100):.2f}%" if total_in_scope > 0 else "0.00%"
            label = f"{turkish_upper(char)}/{char}"
            print(f"{label:^6} | {durum:^14} | {count:^16} | {pct:^12}")

        print("=" * 62)
        print(f"Kapsam İçi Toplam Madde: {total_in_scope}")
        excluded_display = [f"{turkish_upper(c)}/{c}" for c in sorted(list(EXCLUDED_LETTERS))]
        print(f"Kapsam Dışı Harfler: {', '.join(excluded_display)}")

        # En sığ 5 harf
        shallowest_5 = sorted(in_scope.items(), key=lambda x: x[1])[:5]
        print("\n" + "#" * 45)
        print("EN SIĞ 5 HARF (PASAPAROLA RİSK GRUBU)")
        print("#" * 45)
        for rank, (char, count) in enumerate(shallowest_5, 1):
            print(f"{rank}. Harf '{turkish_upper(char)}/{char}': {count} madde")
        print("#" * 45 + "\n")


# =====================================================================
# 3. CLI KOMUT DİREKSİYONU
# =====================================================================
def main():
    parser = argparse.ArgumentParser(description="TDK Sözlük Döküm ve Bölümleme Aracı")
    parser.add_argument("--word", type=str, help="sozluk.gov.tr üzerinden tek kelime sorgula (önbellekli)")
    parser.add_argument("--dump", action="store_true", help="Tüm sözlüğü JSONL harf dosyalarına böl")
    parser.add_argument("--stats", action="store_true", help="Harf dağılım tablosunu ve en sığ harfleri göster")
    parser.add_argument("--letter", type=str, help="Sadece belirtilen harfin dökümünü çıkar/göster (örn: ç)")
    parser.add_argument("--output-dir", type=str, default=DEFAULT_OUTPUT_DIR, help="Çıktı dizini")

    args = parser.parse_args()

    if args.word:
        client = TDKApiClient()
        res = client.get_word_record(args.word)
        if res:
            print(json.dumps(res, ensure_ascii=False, indent=2))
        else:
            print(f"'{args.word}' için TDK kaydı bulunamadı veya geçersiz.")
        return

    extractor = TDKOfflineExtractor()
    extractor.ensure_database()

    records = extractor.get_all_records(filter_single_word=True, filter_special=True)
    partitioned = extractor.partition_by_letter(records, output_dir=args.output_dir)

    if args.letter:
        target_char = turkish_lower(args.letter.strip())[0]
        items = partitioned.get(target_char, [])
        out_file = os.path.join(args.output_dir, f"{target_char}.jsonl")
        print(f"[+] '{target_char.upper()}' harfi için {len(items)} madde '{out_file}' dosyasına yazıldı.")

    extractor.print_statistics(partitioned)


if __name__ == "__main__":
    main()
