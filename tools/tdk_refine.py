"""
TDK Sözlük Arıtma Aracı (TDK Dictionary Refiner)
rolla / Pasaparola soru üretimi için oynanabilir aday havuzu hazırlar.

tdk_extractor.py'nin ham dökümündeki üç yapısal sorunu çözer:

  1. Havuzun ~%40'ı oyunda kullanılamayan türetme maddesidir
     ("çerezlenme -> Çerezlenmek işi" gibi döngüsel tanımlar, "-ebilmek"
     yeterlilik fiilleri, tek kelimelik çapraz göndermeler). Bunlar ANLAM
     seviyesinde elenir; maddenin diğer anlamları sağlamsa madde korunur.

  2. Ham dökümde "ozellikler" madde seviyesine düzleştirildiği için
     anlam-özellik bağı kaybolur (örn. "çakı" maddesi, yalnızca 2. anlamına
     ait olan "hayvan bilimi" etiketini alır). Burada her anlam kendi
     etiketini taşır.

  3. Veritabanının ipucu yazımı için en değerli tabloları kullanılmaz.
     Bu araç 45.000+ örnek cümleyi (ornek), kökenleri (lisan), birleşikleri
     ve telaffuzu kayda ekler.

Ayrıca her madde için bir TANINIRLIK TAHMİNİ üretir. DİKKAT: TDK
veritabanında kelime sıklığı verisi YOKTUR. Bu puan, sözlüğün kendi
sinyallerinden (örnek cümle verilmiş mi, birleşik türetmiş mi, kaç anlamı
var, eskimiş/ağız etiketli mi) türetilen bir VEKİL ÖLÇÜDÜR, ölçülmüş
frekans değildir. Gerçek frekans listesi varsa --frekans ile verilir ve
tahminin yerine geçer; kayıtlardaki "zorluk_kaynak" alanı hangisinin
kullanıldığını söyler.

Kullanım:
    python tools/tdk_refine.py                      # tüm harfler
    python tools/tdk_refine.py --harf ç             # tek harf
    python tools/tdk_refine.py --harf ç --ornekle 15   # çıktıdan örnek göster
    python tools/tdk_refine.py --harf ç --elenen-ornek 15  # NE elendiğini göster
    python tools/tdk_refine.py --frekans data/frekans.txt  # gerçek frekansla
"""

import argparse
import html
import json
import os
import random
import re
import sqlite3
import sys
import unicodedata
from collections import Counter, defaultdict
from typing import Dict, List, Optional, Set

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
DATA_DIR = os.path.join(PROJECT_ROOT, "data")

DEFAULT_DB_FILE = os.path.join(DATA_DIR, "v12.gts.sqlite3.db")
DEFAULT_OUTPUT_DIR = os.path.join(DATA_DIR, "tdk_temiz")
REJECT_SUBDIR = "_elenen"
REPORT_FILE = "_rapor.json"

TR_ALPHABET = [
    "a", "b", "c", "ç", "d", "e", "f", "g", "ğ", "h",
    "ı", "i", "j", "k", "l", "m", "n", "o", "ö", "p",
    "r", "s", "ş", "t", "u", "ü", "v", "y", "z",
]

# Pasaparola turunda sorulmayan harfler
EXCLUDED_LETTERS = {"ğ", "ı", "j"}

# Bu etiketler kelimeyi genel oyuncu için zorlaştırır
NADIR_ETIKETLER = {"eskimiş", "ağızlardan", "halk ağzında"}
UZMANLIK_ETIKETLERI = {
    "tıp", "kimya", "fizik", "felsefe", "anatomi", "biyoloji", "jeoloji",
    "matematik", "dil bilgisi", "ruh bilimi", "toplum bilimi", "mantık",
    "gök bilimi", "madencilik", "ekonomi", "hukuk", "askerlik", "denizcilik",
    "teknik", "bitki bilimi", "hayvan bilimi", "coğrafya", "halk bilimi",
    "su ürünleri", "mimarlık", "tiyatro", "müzik", "edebiyat", "dil bilimi",
}

# ---------------------------------------------------------------------------
# Metin yardımcıları
# ---------------------------------------------------------------------------

def turkish_lower(text: str) -> str:
    """Türkçe küçük harf dönüşümü (I -> ı, İ -> i)."""
    if not text:
        return ""
    return text.translate(str.maketrans({"I": "ı", "İ": "i"})).lower()


def turkish_upper(text: str) -> str:
    if not text:
        return ""
    return text.translate(str.maketrans({"i": "İ", "ı": "I"})).upper()


def clean_text(raw: Optional[str]) -> str:
    """HTML etiketlerini, yönlendirme simgelerini ve fazla boşlukları temizler."""
    if not raw:
        return ""
    text = html.unescape(raw)
    text = re.sub(r"<[^>]+>", "", text)
    text = re.sub(r"[▶►▼◀▪■]", "", text)
    return re.sub(r"\s+", " ", text).strip()


def fold(text: str) -> str:
    """Karşılaştırma için: küçük harf + aksan/şapka sadeleştirme (â -> a)."""
    low = turkish_lower(text)
    decomposed = unicodedata.normalize("NFD", low)
    stripped = "".join(c for c in decomposed if unicodedata.category(c) != "Mn")
    return unicodedata.normalize("NFC", stripped)


# ---------------------------------------------------------------------------
# Anlam seviyesi elemeler
# ---------------------------------------------------------------------------

# "Çerezlenmek işi", "Üşümek durumu", "Çöktürme işini yaptırmak",
# "Çatıştırma işi yapılmak" — tanım boş şablon, ettirgen/edilgen türevler dâhil
RE_SABLON_ISI = re.compile(
    r"^\S+(?:me|ma|mek|mak)\s+(?:işi|işini|işine|durumu|hâli|hali)\b", re.IGNORECASE
)
# "güç (I)" — romen rakamlı eş sesli göndermesi de çapraz göndermedir
RE_CAPRAZ_ROMEN = re.compile(r"^\S+\s*\([IVXLC]+\)\.?$")
# "Üniversiteli olma durumu", "Çift olma durumu"
RE_SABLON_OLMA = re.compile(
    r"^\S+(?:\s+\S+)?\s+(?:olma|olması|olmak)\s+(?:durumu|hâli|hali|işi)\b", re.IGNORECASE
)
# Yeterlilik fiili: çözünebilmek, çuvallayabilmek
RE_YETERLILIK = re.compile(r"(?:abilmek|ebilmek)$", re.IGNORECASE)
# Tezlik fiili: salıvermek, acıkıvermek, çoğaltıvermek
RE_TEZLIK = re.compile(r"(?:[ıiuü]ver|[ae]yver)mek$", re.IGNORECASE)


def _ortak_onek(a: str, b: str) -> int:
    n = 0
    for x, y in zip(a, b):
        if x != y:
            break
        n += 1
    return n


def cevap_siziyor_mu(madde: str, anlam: str) -> bool:
    """
    Tanım, maddenin kökünü ele veriyor mu?
    ("çaldırmak" -> "Çalma işini yaptırmak", "çevrimsel" -> "Çevrimle ilgili")

    Ölçüt: tanımdaki bir kelimeyle madde en az 4 harflik ortak öneke sahip,
    ya da ortak önek 3+ harf VE kısa olanın en az %60'ını kaplıyor.
    Eşik gevşek tutulur; bu bir ELEME değil İŞARETLEME olduğu için
    yanlış pozitifin maliyeti sadece üretim kurallarına fazladan uyarı düşmesidir.
    """
    m = fold(madde)
    for kelime in re.findall(r"\w+", fold(anlam)):
        lcp = _ortak_onek(m, kelime)
        if lcp >= 4 or (lcp >= 3 and lcp >= 0.6 * min(len(m), len(kelime))):
            return True
    return False


def anlam_elenir_mi(madde: str, anlam: str) -> Optional[str]:
    """
    Anlam oynanamaz ise eleme sebebini, oynanabilir ise None döner.

    Yalnızca İÇERİĞİ OLMAYAN tanımlar elenir. Kökü ele veren ama bilgi taşıyan
    tanımlar elenmez, işaretlenir (bkz. cevap_siziyor_mu) — çünkü ipucunu
    sözlük değil üretim aşaması yazacak ve içerik oradan geliyor.
    """
    if not anlam:
        return "bos_tanim"

    kelimeler = anlam.rstrip(".").split()

    # Tanım tek kelime -> eş anlamlıya çapraz gönderme ("çıngırdak -> çıngırak").
    # Cevabın yerine başka bir cevap koyar, ipucu üretilemez.
    if len(kelimeler) == 1 or RE_CAPRAZ_ROMEN.match(anlam):
        return "capraz_gonderme"

    # Boş şablon: "Çerezlenmek işi" / "Çift olma durumu".
    # SADECE şablondaki kök maddeyle aynıysa elenir — o zaman tanımda
    # maddeden başka hiçbir bilgi kalmaz. "çekidüzen -> Düzenli olma durumu"
    # gibi kök sızdırmayan şablonlar KORUNUR, çünkü ipucu yazılabilir.
    if RE_SABLON_ISI.match(anlam) or RE_SABLON_OLMA.match(anlam):
        if cevap_siziyor_mu(madde, anlam):
            return "iceriksiz_dongusel_tanim"

    return None


def madde_elenir_mi(madde: str, ozel_mi: int) -> Optional[str]:
    """
    Madde başlığı seviyesinde eleme. Sebep veya None.

    NOT: m.cogul_mu bilerek KULLANILMAZ. TDK bu bayrağı "ahlak", "ahbap",
    "ahali" gibi Arapça kırık çoğullara da koyuyor; bunlar Pasaparola için
    gayet geçerli cevaplardır ve filtreye alınırsa 600+ iyi kelime kaybedilir.
    """
    if not madde:
        return "bos_madde"
    if ozel_mi == 1:
        return "ozel_ad"
    if " " in madde:
        return "cok_kelimeli"
    if not madde.isalpha():
        return "alfabetik_degil"
    if madde[0] in ".-(\"'":
        return "deyim_sablonu"
    if RE_YETERLILIK.search(madde):
        return "yeterlilik_fiili"
    if RE_TEZLIK.search(madde):
        return "tezlik_fiili"
    if len(madde) < 2:
        return "tek_harf"
    if len(madde) > 16:
        return "asiri_uzun"
    return None


# ---------------------------------------------------------------------------
# Tanınırlık tahmini (VEKİL ölçü — ölçülmüş frekans değil)
# ---------------------------------------------------------------------------

def taninirlik_tahmini(kayit: Dict) -> int:
    """
    0-100 arası tanınırlık vekil puanı.

    Sinyaller ve gerekçeleri:
      + TDK örnek cümle vermişse  -> kelime edebi/günlük kullanımda geçiyor
      + Birleşik türetmişse       -> dile yerleşmiş ("ağız" 60+ birleşik)
      + Çok anlamlıysa            -> çok anlamlılık kullanım sıklığıyla artar
      + Kısaysa                   -> kısa kelimeler istatistiksel olarak yaygın
      - Tüm anlamları eskimiş/ağız-> genel oyuncu bilmez
      - Yalnızca uzmanlık alanı   -> genel oyuncu bilmez
    """
    puan = 30
    anlamlar = kayit["anlamlar"]

    ornek_say = sum(len(a["ornekler"]) for a in anlamlar)
    if ornek_say >= 1:
        puan += 25
    if ornek_say >= 3:
        puan += 10

    birlesik_say = len(kayit.get("birlesikler") or [])
    if birlesik_say >= 1:
        puan += 15
    if birlesik_say >= 10:
        puan += 10

    puan += min(15, 5 * (len(anlamlar) - 1))

    uzunluk = len(kayit["madde"])
    if uzunluk <= 6:
        puan += 10
    elif uzunluk <= 8:
        puan += 5
    elif uzunluk >= 12:
        puan -= 10

    tum_etiketler: List[Set[str]] = [set(a["ozellikler"]) for a in anlamlar]
    if tum_etiketler and all(et & NADIR_ETIKETLER for et in tum_etiketler):
        puan -= 30
    if tum_etiketler and all(et & UZMANLIK_ETIKETLERI for et in tum_etiketler):
        puan -= 15

    # Maddenin 1. anlamı elendiyse geriye yan/uzak anlamlar kalmıştır.
    # ("çarpma"nın 1. anlamı "Çarpmak işi" gidince ilk sırada olta iğnesi kalır.)
    # Kelime tanıdık olsa da o anlamdan yazılacak ipucu zorlaşır.
    if kayit.get("ana_anlam_elendi"):
        puan -= 15

    return max(0, min(100, puan))


def zorluk_kademesi(puan: int) -> int:
    """Tanınırlık puanını 1 (kolay) - 3 (zor) kademesine çevirir."""
    if puan >= 60:
        return 1
    if puan >= 38:
        return 2
    return 3


def frekans_listesi_yukle(path: str) -> Dict[str, int]:
    """
    'kelime<TAB>sayi' veya 'kelime sayi' satırlarından frekans listesi okur.
    Sayı sütunu yoksa satır sırası rank olarak kullanılır.
    """
    frek: Dict[str, int] = {}
    with open(path, encoding="utf-8") as f:
        for sira, satir in enumerate(f):
            satir = satir.strip()
            if not satir or satir.startswith("#"):
                continue
            parcalar = re.split(r"[\t ]+", satir)
            kelime = fold(parcalar[0])
            if len(parcalar) > 1 and parcalar[1].isdigit():
                frek[kelime] = max(frek.get(kelime, 0), int(parcalar[1]))
            else:
                frek.setdefault(kelime, max(1, 1_000_000 - sira))
    return frek


def frekanstan_zorluk(madde: str, frek: Dict[str, int], esikler: List[int]) -> Optional[int]:
    sayi = frek.get(fold(madde))
    if sayi is None:
        return None
    if sayi >= esikler[0]:
        return 1
    if sayi >= esikler[1]:
        return 2
    return 3


# ---------------------------------------------------------------------------
# Veritabanı okuma
# ---------------------------------------------------------------------------

class SozlukArindirici:
    def __init__(self, db_path: str = DEFAULT_DB_FILE, ornek_limit: int = 3):
        if not os.path.exists(db_path):
            raise FileNotFoundError(
                f"Sözlük veritabanı yok: {db_path}\n"
                f"Önce 'python tools/tdk_extractor.py --dump' çalıştırıp indirin."
            )
        self.db_path = db_path
        self.ornek_limit = ornek_limit
        self.eleme_sayaci: Counter = Counter()
        self.elenenler: List[Dict] = []

    def _ornekleri_getir(self, conn) -> Dict[int, List[str]]:
        """anlam_id -> örnek cümleler."""
        cur = conn.cursor()
        cur.execute("SELECT anlam_id, ornek FROM ornek ORDER BY anlam_id, ornek_sira")
        harita: Dict[int, List[str]] = defaultdict(list)
        for anlam_id, ornek in cur:
            if len(harita[anlam_id]) >= self.ornek_limit:
                continue
            temiz = clean_text(ornek)
            if temiz:
                harita[anlam_id].append(temiz)
        return harita

    def _ozellikleri_getir(self, conn) -> Dict[int, List[str]]:
        """anlam_id -> özellik adları. Anlam-özellik bağı KORUNUR."""
        cur = conn.cursor()
        cur.execute(
            """SELECT ao.anlam_id, o.tam_adi
               FROM anlam_ozellik ao
               JOIN ozellik o ON o.ozellik_id = ao.ozellik_id"""
        )
        harita: Dict[int, Set[str]] = defaultdict(set)
        for anlam_id, tam_adi in cur:
            temiz = clean_text(tam_adi)
            if temiz:
                harita[anlam_id].add(temiz)
        return {k: sorted(v) for k, v in harita.items()}

    def kayitlari_uret(self, hedef_harf: Optional[str] = None) -> List[Dict]:
        conn = sqlite3.connect(self.db_path)
        print("[*] Yardımcı tablolar okunuyor (ornek, anlam_ozellik)...")
        ornek_haritasi = self._ornekleri_getir(conn)
        ozellik_haritasi = self._ozellikleri_getir(conn)

        print("[*] Maddeler işleniyor...")
        cur = conn.cursor()
        cur.execute(
            """SELECT m.madde_id, m.madde, m.kac, m.ozel_mi, m.cogul_mu,
                      m.lisan, m.telaffuz, m.birlesikler,
                      a.anlam_id, a.anlam_sira, a.anlam
               FROM madde m
               LEFT JOIN anlam a ON a.madde_id = m.madde_id
               ORDER BY m.madde_id, a.anlam_sira"""
        )

        ham: Dict[int, Dict] = {}
        elenen_madde_ids: Set[int] = set()

        for (mid, madde_raw, kac, ozel_mi, cogul_mu, lisan, telaffuz,
             birlesikler, anlam_id, anlam_sira, anlam_raw) in cur:
            if mid in elenen_madde_ids:
                continue

            madde = clean_text(madde_raw)
            if mid not in ham:
                sebep = madde_elenir_mi(madde, ozel_mi or 0)
                if sebep:
                    elenen_madde_ids.add(mid)
                    self.eleme_sayaci[sebep] += 1
                    if madde and madde.isalpha() and " " not in madde:
                        self._elenen_kaydet(madde, sebep, None)
                    continue

                harf = turkish_lower(madde)[0]
                if hedef_harf and harf != hedef_harf:
                    elenen_madde_ids.add(mid)
                    continue

                ham[mid] = {
                    "madde": madde,
                    "madde_id": mid,
                    "esses_no": kac or 0,
                    "harf": harf,
                    "koken": clean_text(lisan) or None,
                    "telaffuz": clean_text(telaffuz) or None,
                    "birlesikler": [
                        b.strip() for b in (birlesikler or "").split(",") if b.strip()
                    ],
                    "anlamlar": [],
                    "ana_anlam_elendi": False,
                }

            if not anlam_id or not anlam_raw:
                continue

            anlam = clean_text(anlam_raw)
            sebep = anlam_elenir_mi(ham[mid]["madde"], anlam)
            if sebep:
                self.eleme_sayaci[sebep] += 1
                self._elenen_kaydet(ham[mid]["madde"], sebep, anlam)
                if anlam_sira == 1:
                    ham[mid]["ana_anlam_elendi"] = True
                continue

            ham[mid]["anlamlar"].append({
                "sira": anlam_sira,
                "anlam": anlam,
                "ozellikler": ozellik_haritasi.get(anlam_id, []),
                "ornekler": ornek_haritasi.get(anlam_id, []),
                # True ise: tanım maddenin kökünü içeriyor. Üretim kuralları
                # ipucunda bu kökü kullanmamalı, yoksa cevabı ele verir.
                "cevap_siziyor": cevap_siziyor_mu(ham[mid]["madde"], anlam),
            })

        conn.close()

        kayitlar = []
        for kayit in ham.values():
            if not kayit["anlamlar"]:
                self.eleme_sayaci["tum_anlamlari_elendi"] += 1
                self._elenen_kaydet(kayit["madde"], "tum_anlamlari_elendi", None)
                continue
            kayit["uzunluk"] = len(kayit["madde"])
            kayit["taninirlik"] = taninirlik_tahmini(kayit)
            kayit["zorluk"] = zorluk_kademesi(kayit["taninirlik"])
            kayit["zorluk_kaynak"] = "tahmin"
            kayitlar.append(kayit)

        print(f"[+] Oynanabilir aday madde: {len(kayitlar)}")
        return kayitlar

    def _elenen_kaydet(self, madde: str, sebep: str, anlam: Optional[str]):
        if len(self.elenenler) < 200_000:
            self.elenenler.append({"madde": madde, "neden": sebep, "anlam": anlam})


# ---------------------------------------------------------------------------
# Yazma ve raporlama
# ---------------------------------------------------------------------------

def zorluklari_frekansla_guncelle(kayitlar: List[Dict], frek: Dict[str, int]) -> int:
    """Frekans listesinde bulunan maddelerin zorluğunu ölçüme göre değiştirir."""
    sayilar = sorted(frek.values(), reverse=True)
    if not sayilar:
        return 0
    esikler = [
        sayilar[int(len(sayilar) * 0.15)],   # üst %15 -> kolay
        sayilar[int(len(sayilar) * 0.50)],   # üst %50 -> orta
    ]
    guncellenen = 0
    for k in kayitlar:
        z = frekanstan_zorluk(k["madde"], frek, esikler)
        if z is not None:
            k["zorluk"] = z
            k["zorluk_kaynak"] = "frekans"
            guncellenen += 1
    return guncellenen


def harflere_yaz(kayitlar: List[Dict], output_dir: str) -> Dict[str, int]:
    os.makedirs(output_dir, exist_ok=True)
    gruplar: Dict[str, List[Dict]] = defaultdict(list)
    for k in kayitlar:
        gruplar[k["harf"]].append(k)

    sayimlar = {}
    for harf, items in gruplar.items():
        # Tanınırlığı yüksek olan başa: üretimde önce iyi kelimeler harcanır
        items.sort(key=lambda x: (-x["taninirlik"], x["madde"]))
        yol = os.path.join(output_dir, f"{harf}.jsonl")
        with open(yol, "w", encoding="utf-8") as f:
            for item in items:
                f.write(json.dumps(item, ensure_ascii=False) + "\n")
        sayimlar[harf] = len(items)
    return sayimlar


def elenenleri_yaz(elenenler: List[Dict], output_dir: str):
    """Filtre denetlenebilir olsun diye elenenler sebebiyle birlikte yazılır."""
    hedef = os.path.join(output_dir, REJECT_SUBDIR)
    os.makedirs(hedef, exist_ok=True)
    gruplar: Dict[str, List[Dict]] = defaultdict(list)
    for e in elenenler:
        if e["madde"]:
            gruplar[turkish_lower(e["madde"])[0]].append(e)
    for harf, items in gruplar.items():
        if harf not in TR_ALPHABET:
            continue
        with open(os.path.join(hedef, f"{harf}.jsonl"), "w", encoding="utf-8") as f:
            for item in items:
                f.write(json.dumps(item, ensure_ascii=False) + "\n")


def rapor_yaz(kayitlar: List[Dict], sayimlar: Dict[str, int],
              eleme_sayaci: Counter, output_dir: str, frekans_kullanildi: bool,
              hedef_harf: Optional[str] = None):
    zorluk_dagilimi: Dict[str, Counter] = defaultdict(Counter)
    for k in kayitlar:
        zorluk_dagilimi[k["harf"]][k["zorluk"]] += 1

    # Tek harf işlendiyse tabloyu diğer 25 harf için "0" ile doldurma
    if hedef_harf:
        kapsam = [hedef_harf]
    else:
        kapsam = [h for h in TR_ALPHABET if h not in EXCLUDED_LETTERS]
    toplam = sum(sayimlar.get(h, 0) for h in kapsam)

    print("\n" + "=" * 74)
    print("ARITILMIŞ HAVUZ — HARF BAŞINA OYNANABİLİR ADAY")
    print("=" * 74)
    # Oyunda her harften TEK soru sorulur; bir harfin kolay havuzundaki aday
    # sayısı = o harfin tekrara düşmeden kaç oyun besleyebileceğidir.
    print(f"{'HARF':^6}|{'TOPLAM':^9}|{'KOLAY':^8}|{'ORTA':^8}|{'ZOR':^8}|{'KAÇ OYUNLUK':^18}")
    print("-" * 74)
    riskli = []
    for harf in kapsam:
        n = sayimlar.get(harf, 0)
        d = zorluk_dagilimi[harf]
        kolay = d[1]
        if kolay < 100:
            durum = f"{kolay} oyun (SIĞ)"
            riskli.append((harf, kolay))
        else:
            durum = f"{kolay} oyun"
        print(f"{turkish_upper(harf)}/{harf:^4}|{n:^9}|{kolay:^8}|{d[2]:^8}|{d[3]:^8}|{durum:^18}")
    print("=" * 74)
    print(f"Kapsam içi toplam oynanabilir aday: {toplam}")
    print(f"Zorluk kaynağı: {'ölçülmüş frekans listesi' if frekans_kullanildi else 'TAHMİN (vekil puan)'}")

    sizintili = sum(1 for k in kayitlar if any(a["cevap_siziyor"] for a in k["anlamlar"]))
    print(f"Tanımı kökü ele veren madde: {sizintili} "
          f"(%{sizintili / len(kayitlar) * 100:.1f}) — elenmedi, işaretlendi; "
          f"üretim kuralları bu kökü ipucunda kullanmamalı")

    if riskli:
        print("\n[!] Kolay havuzu 100 oyunun altında kalan harfler. Uzun vadede")
        print("    bu harflerde orta kademeye inmek ya da havuzu başka kaynakla")
        print("    beslemek gerekecek:")
        for harf, kolay in sorted(riskli, key=lambda x: x[1]):
            print(f"      {turkish_upper(harf)}/{harf}: {kolay} kolay aday")

    print("\n" + "-" * 74)
    print("ELEME SEBEPLERİ")
    print("-" * 74)
    for sebep, adet in eleme_sayaci.most_common():
        print(f"  {sebep:<32}{adet:>8}")

    rapor = {
        "kapsam_ici_toplam": toplam,
        "harf_sayimlari": sayimlar,
        "zorluk_dagilimi": {h: dict(c) for h, c in zorluk_dagilimi.items()},
        "eleme_sayaci": dict(eleme_sayaci),
        "zorluk_kaynak": "frekans" if frekans_kullanildi else "tahmin",
    }
    with open(os.path.join(output_dir, REPORT_FILE), "w", encoding="utf-8") as f:
        json.dump(rapor, f, ensure_ascii=False, indent=2)
    print(f"\n[+] Rapor yazıldı: {os.path.join(output_dir, REPORT_FILE)}")


def ornek_goster(kayitlar: List[Dict], adet: int):
    print("\n" + "=" * 74)
    print(f"ÇIKTIDAN RASTGELE {adet} ÖRNEK (gözle doğrulama için)")
    print("=" * 74)
    for k in random.sample(kayitlar, min(adet, len(kayitlar))):
        a0 = k["anlamlar"][0]
        print(f"\n  {k['madde']}  (zorluk {k['zorluk']}, tanınırlık {k['taninirlik']})")
        print(f"    etiket : {', '.join(a0['ozellikler']) or '-'}")
        print(f"    tanım  : {a0['anlam'][:90]}")
        if a0["ornekler"]:
            print(f"    örnek  : {a0['ornekler'][0][:90]}")
        if k["koken"]:
            print(f"    köken  : {k['koken']}")


def elenen_goster(elenenler: List[Dict], adet: int, harf: Optional[str]):
    havuz = [e for e in elenenler if not harf or turkish_lower(e["madde"] or " ")[0] == harf]
    print("\n" + "=" * 74)
    print(f"ELENENLERDEN RASTGELE {adet} ÖRNEK (filtre fazla agresif mi?)")
    print("=" * 74)
    for e in random.sample(havuz, min(adet, len(havuz))):
        satir = f"  [{e['neden']:<26}] {e['madde']}"
        if e["anlam"]:
            satir += f"  ->  {e['anlam'][:55]}"
        print(satir)


# ---------------------------------------------------------------------------

def main():
    p = argparse.ArgumentParser(
        description="TDK ham dökümünü Pasaparola için oynanabilir aday havuzuna arıtır."
    )
    p.add_argument("--harf", type=str, help="Sadece bu harfi işle (örn: ç)")
    p.add_argument("--db", type=str, default=DEFAULT_DB_FILE, help="TDK SQLite yolu")
    p.add_argument("--output-dir", type=str, default=DEFAULT_OUTPUT_DIR, help="Çıktı dizini")
    p.add_argument("--ornek-limit", type=int, default=3, help="Anlam başına örnek cümle sayısı")
    p.add_argument("--frekans", type=str, help="Frekans listesi ('kelime<TAB>sayi'). Zorluk tahminini ölçümle değiştirir.")
    p.add_argument("--ornekle", type=int, default=0, help="Çıktıdan N rastgele kayıt göster")
    p.add_argument("--elenen-ornek", type=int, default=0, help="Elenenlerden N rastgele kayıt göster")
    p.add_argument("--seed", type=int, default=None, help="Örnekleme için rastgelelik tohumu")
    args = p.parse_args()

    if args.seed is not None:
        random.seed(args.seed)

    hedef_harf = turkish_lower(args.harf.strip())[0] if args.harf else None
    if hedef_harf and hedef_harf in EXCLUDED_LETTERS:
        print(f"[!] '{hedef_harf}' Pasaparola kapsamı dışında ama yine de işleniyor.")

    arindirici = SozlukArindirici(db_path=args.db, ornek_limit=args.ornek_limit)
    kayitlar = arindirici.kayitlari_uret(hedef_harf=hedef_harf)

    if not kayitlar:
        print("[!] Hiç kayıt üretilmedi.")
        return

    frekans_kullanildi = False
    if args.frekans:
        if os.path.exists(args.frekans):
            frek = frekans_listesi_yukle(args.frekans)
            n = zorluklari_frekansla_guncelle(kayitlar, frek)
            frekans_kullanildi = True
            print(f"[+] Frekans listesi uygulandı: {n}/{len(kayitlar)} madde eşleşti "
                  f"(eşleşmeyenler tahmini puanla kaldı).")
        else:
            print(f"[!] Frekans dosyası bulunamadı: {args.frekans} — tahmin kullanılıyor.")

    sayimlar = harflere_yaz(kayitlar, args.output_dir)
    elenenleri_yaz(arindirici.elenenler, args.output_dir)
    rapor_yaz(kayitlar, sayimlar, arindirici.eleme_sayaci, args.output_dir,
              frekans_kullanildi, hedef_harf)

    if args.ornekle:
        ornek_goster(kayitlar, args.ornekle)
    if args.elenen_ornek:
        elenen_goster(arindirici.elenenler, args.elenen_ornek, hedef_harf)


if __name__ == "__main__":
    main()
