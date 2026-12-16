"""
TDK Dictionary Extractor & Query Tool
Prepared for Rolla / Pasaparola clue-bank data preparation.

Features:
1. Live lookups against the sozluk.gov.tr/gts endpoint (with SQLite cache + rate limiting).
2. Bulk dump and per-letter partitioning from the TDK 12th Edition offline SQLite database (v12.gts.sqlite3.db).
3. Turkish-aware case folding (I -> ı, İ -> i, distinguishing ç/c, ö/o, etc.).
4. Per-letter JSONL output: {"madde": "...", "anlamlar": ["..."], "ozellikler": ["..."]}.
5. Per-letter depth statistics excluding Ğ, I, and J.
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
from typing import Dict, List, Optional, Tuple

# Ensure UTF-8 output support on Windows consoles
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

# Letters excluded from the game round
EXCLUDED_LETTERS = {"ğ", "ı", "j"}

# Turkish alphabet order
TR_ALPHABET = [
    "a", "b", "c", "ç", "d", "e", "f", "g", "ğ", "h",
    "ı", "i", "j", "k", "l", "m", "n", "o", "ö", "p",
    "r", "s", "ş", "t", "u", "ü", "v", "y", "z",
]


def turkish_lower(text: str) -> str:
    """Perform Turkish-aware lowercasing (I -> ı, İ -> i)."""
    if not text:
        return ""
    trans = str.maketrans({"I": "ı", "İ": "i"})
    return text.translate(trans).lower()


def turkish_upper(text: str) -> str:
    """Perform Turkish-aware uppercasing (i -> İ, ı -> I)."""
    if not text:
        return ""
    trans = str.maketrans({"i": "İ", "ı": "I"})
    return text.translate(trans).upper()


def clean_text(raw: Optional[str]) -> str:
    """Strip HTML tags, special symbols, and extra whitespace."""
    if not raw:
        return ""
    text = html.unescape(raw)
    text = re.sub(r"<[^>]+>", "", text)
    text = re.sub(r"[\u25ba\u25bc\u25b6\u25c0▪■►]", "", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


# =====================================================================
# 1. LIVE API CLIENT (sozluk.gov.tr/gts + SQLite Cache + Rate Limiting)
# =====================================================================
class TDKApiClient:
    """HTTP client for querying sozluk.gov.tr/gts with local SQLite caching."""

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
        """Fetch raw word payload. Returns (raw_json_str, status_code, from_cache)."""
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
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
            ),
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
        except Exception:
            self.last_request_time = time.time()
            return None, -1, False

    def get_word_record(self, word: str) -> Optional[Dict]:
        """Fetch a word and convert it to a standard {madde, anlamlar[], ozellikler[]} record."""
        body, status, _ = self.fetch_word_raw(word)
        if not body or status != 200:
            return None

        try:
            data = json.loads(body)
            if not isinstance(data, list) or not data or "error" in data:
                return None

            entry = data[0]
            headword = clean_text(entry.get("madde", word))
            senses = []
            tags_set = set()

            for sense_item in entry.get("anlamlarListe", []):
                sense_text = clean_text(sense_item.get("anlam"))
                if sense_text:
                    senses.append(sense_text)
                for tag_item in sense_item.get("ozelliklerListe", []):
                    tag_name = clean_text(tag_item.get("tam_adi"))
                    if tag_name:
                        tags_set.add(tag_name)

            if not senses:
                return None

            return {
                "madde": headword,
                "anlamlar": senses,
                "ozellikler": sorted(list(tags_set)),
            }
        except Exception:
            return None


# =====================================================================
# 2. OFFLINE DUMP AND PARTITIONING (Offline TDK SQLite DB)
# =====================================================================
class TDKOfflineExtractor:
    """Extracts and partitions entries from the offline TDK SQLite database."""

    def __init__(self, db_path: str = DEFAULT_DB_FILE):
        self.db_path = db_path

    def ensure_database(self):
        """Download the TDK SQLite database from the upstream repository if missing."""
        if os.path.exists(self.db_path):
            return
        print(f"[*] TDK SQLite database not found; downloading: {TDK_SQLITE_URL}")
        urllib.request.urlretrieve(TDK_SQLITE_URL, self.db_path)
        print(f"[+] Download complete: {self.db_path} ({os.path.getsize(self.db_path)} bytes)")

    def get_all_records(self, filter_single_word: bool = True, filter_special: bool = True) -> List[Dict]:
        """Load all dictionary entries together with their senses and grammar/domain tags."""
        self.ensure_database()
        conn = sqlite3.connect(self.db_path)
        cur = conn.cursor()

        print("[*] Reading dictionary database...")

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

        for mid, raw_headword, is_proper, aid, _sense_order, raw_sense, raw_tag in cur:
            if not raw_headword:
                continue

            headword = clean_text(raw_headword)
            # Filter out idiom templates starting with punctuation (e.g. "... durumunda olmak")
            if headword.startswith((".", "-", "(", "\"", "'")):
                continue

            if filter_special and is_proper == 1:
                continue

            if filter_single_word and (" " in headword or not headword.isalpha()):
                continue

            if mid not in records_by_id:
                records_by_id[mid] = {
                    "headword": headword,
                    "senses_by_id": {},
                    "tags_set": set(),
                }

            rec = records_by_id[mid]
            if aid and raw_sense:
                sense_clean = clean_text(raw_sense)
                if sense_clean:
                    rec["senses_by_id"][aid] = sense_clean

            if raw_tag:
                tag_clean = clean_text(raw_tag)
                if tag_clean:
                    rec["tags_set"].add(tag_clean)

        conn.close()

        final_records = []
        for data in records_by_id.values():
            senses = list(data["senses_by_id"].values())
            if not senses:
                continue
            final_records.append({
                "madde": data["headword"],
                "anlamlar": senses,
                "ozellikler": sorted(list(data["tags_set"])),
            })

        print(f"[+] Total valid entries: {len(final_records)}")
        return final_records

    def partition_by_letter(
        self, records: List[Dict], output_dir: str = DEFAULT_OUTPUT_DIR
    ) -> Dict[str, List[Dict]]:
        """Partition records by initial letter using Turkish casing rules and save JSONL files."""
        os.makedirs(output_dir, exist_ok=True)
        partitioned: Dict[str, List[Dict]] = {char: [] for char in TR_ALPHABET}

        for rec in records:
            headword = rec["madde"]
            low = turkish_lower(headword)
            if not low:
                continue
            first_char = low[0]
            if first_char in partitioned:
                partitioned[first_char].append(rec)

        for char, items in partitioned.items():
            out_file = os.path.join(output_dir, f"{char}.jsonl")
            with open(out_file, "w", encoding="utf-8") as f:
                for item in items:
                    f.write(json.dumps(item, ensure_ascii=False) + "\n")

        return partitioned

    def print_statistics(self, partitioned: Dict[str, List[Dict]]):
        """Print per-letter entry counts and the 5 shallowest letters."""
        in_scope = {c: len(items) for c, items in partitioned.items() if c not in EXCLUDED_LETTERS}

        print("\n" + "=" * 62)
        print("TURKISH DICTIONARY ENTRY DISTRIBUTION BY LETTER")
        print("=" * 62)
        print(f"{'LETTER':^6} | {'STATUS':^14} | {'ENTRY COUNT':^16} | {'SHARE (%)':^12}")
        print("-" * 62)

        total_in_scope = sum(in_scope.values())
        for char in TR_ALPHABET:
            count = len(partitioned.get(char, []))
            if char in EXCLUDED_LETTERS:
                status = "OUT OF SCOPE"
                pct = "-"
            else:
                status = "IN SCOPE"
                pct = f"{(count / total_in_scope * 100):.2f}%" if total_in_scope > 0 else "0.00%"
            label = f"{turkish_upper(char)}/{char}"
            print(f"{label:^6} | {status:^14} | {count:^16} | {pct:^12}")

        print("=" * 62)
        print(f"Total in-scope entries: {total_in_scope}")
        excluded_display = [f"{turkish_upper(c)}/{c}" for c in sorted(list(EXCLUDED_LETTERS))]
        print(f"Out-of-scope letters: {', '.join(excluded_display)}")

        shallowest_5 = sorted(in_scope.items(), key=lambda x: x[1])[:5]
        print("\n" + "#" * 45)
        print("SHALLOWEST 5 LETTERS (RISK GROUP)")
        print("#" * 45)
        for rank, (char, count) in enumerate(shallowest_5, 1):
            print(f"{rank}. Letter '{turkish_upper(char)}/{char}': {count} entries")
        print("#" * 45 + "\n")


# =====================================================================
# 3. CLI ENTRYPOINT
# =====================================================================
def main():
    parser = argparse.ArgumentParser(description="TDK Dictionary Extractor and Letter Partitioner")
    parser.add_argument("--word", type=str, help="Query a single word via sozluk.gov.tr (cached)")
    parser.add_argument("--dump", action="store_true", help="Dump the full dictionary into per-letter JSONL files")
    parser.add_argument("--stats", action="store_true", help="Show letter distribution table and shallowest letters")
    parser.add_argument("--letter", type=str, help="Extract/report only the specified letter (e.g., ç)")
    parser.add_argument("--output-dir", type=str, default=DEFAULT_OUTPUT_DIR, help="Output directory")

    args = parser.parse_args()

    if args.word:
        client = TDKApiClient()
        res = client.get_word_record(args.word)
        if res:
            print(json.dumps(res, ensure_ascii=False, indent=2))
        else:
            print(f"No valid TDK record found for '{args.word}'.")
        return

    extractor = TDKOfflineExtractor()
    extractor.ensure_database()

    records = extractor.get_all_records(filter_single_word=True, filter_special=True)
    partitioned = extractor.partition_by_letter(records, output_dir=args.output_dir)

    if args.letter:
        target_char = turkish_lower(args.letter.strip())[0]
        items = partitioned.get(target_char, [])
        out_file = os.path.join(args.output_dir, f"{target_char}.jsonl")
        print(f"[+] Wrote {len(items)} entries for '{turkish_upper(target_char)}' to '{out_file}'.")

    extractor.print_statistics(partitioned)


if __name__ == "__main__":
    main()
