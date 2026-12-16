"""
TDK Dictionary Refiner
Prepares a playable Turkish candidate pool for Rolla / Pasaparola clue generation
from the offline TDK 12th Edition SQLite database (v12.gts.sqlite3.db).

Addresses three structural issues in the raw tdk_extractor.py dump:

  1. Roughly 40% of the raw pool consists of unplayable derivative entries
     (circular definitions such as "çerezlenme -> Çerezlenmek işi", potential
     verbs ending in "-ebilmek", and single-word cross-references). These are
     filtered at the SENSE level; if an entry has other valid senses, the entry
     is preserved.

  2. Flattening "ozellikler" to the entry level loses sense-tag bindings
     (e.g., "çakı" receives the "hayvan bilimi" tag that belongs only to sense 2).
     Here each sense retains its own tags.

  3. Valuable tables for clue writing are ignored in the raw dump. This tool
     attaches 45,000+ example sentences (ornek), origins (lisan), compounds,
     and pronunciation to each record.

Also computes a RECOGNIZABILITY ESTIMATE for each entry. NOTE: The TDK database
contains no word-frequency data. This score is a PROXY derived from internal
dictionary signals (example sentences, compounds, sense count, rare/dialect tags),
not a measured corpus frequency. When a real frequency list is available via
--frequency, it overrides the heuristic difficulty tier; the "zorluk_kaynak"
field on each record indicates which source was used ("tahmin" or "frekans").

Schema note: Emitted candidate JSONL files under data/tdk_temiz/ preserve their
existing field names (madde, madde_id, anlamlar, cevap_siziyor, zorluk,
zorluk_kaynak, etc.) for compatibility with existing data/tdk_temiz/*.jsonl
files and validate_clues.py.

Usage:
    python tools/tdk_refine.py                                # all letters
    python tools/tdk_refine.py --letter ç                      # single letter
    python tools/tdk_refine.py --letter ç --sample 15          # show output samples
    python tools/tdk_refine.py --letter ç --rejected-sample 15 # show rejected samples
    python tools/tdk_refine.py --frequency data/freq.txt       # use real frequency list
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
REJECT_SUBDIR = "_rejected"
REPORT_FILE = "_report.json"

TR_ALPHABET = [
    "a", "b", "c", "ç", "d", "e", "f", "g", "ğ", "h",
    "ı", "i", "j", "k", "l", "m", "n", "o", "ö", "p",
    "r", "s", "ş", "t", "u", "ü", "v", "y", "z",
]

# Letters excluded from the game round
EXCLUDED_LETTERS = {"ğ", "ı", "j"}

# Tags from TDK SQLite ozellik.tam_adi that make a word harder for general players
RARE_TAGS = {"eskimiş", "ağızlardan", "halk ağzında"}
DOMAIN_TAGS = {
    "tıp", "kimya", "fizik", "felsefe", "anatomi", "biyoloji", "jeoloji",
    "matematik", "dil bilgisi", "ruh bilimi", "toplum bilimi", "mantık",
    "gök bilimi", "madencilik", "ekonomi", "hukuk", "askerlik", "denizcilik",
    "teknik", "bitki bilimi", "hayvan bilimi", "coğrafya", "halk bilimi",
    "su ürünleri", "mimarlık", "tiyatro", "müzik", "edebiyat", "dil bilimi",
}

# ---------------------------------------------------------------------------
# Text helpers
# ---------------------------------------------------------------------------

def turkish_lower(text: str) -> str:
    """Perform Turkish-aware lowercasing (I -> ı, İ -> i)."""
    if not text:
        return ""
    return text.translate(str.maketrans({"I": "ı", "İ": "i"})).lower()


def turkish_upper(text: str) -> str:
    """Perform Turkish-aware uppercasing (i -> İ, ı -> I)."""
    if not text:
        return ""
    return text.translate(str.maketrans({"i": "İ", "ı": "I"})).upper()


def clean_text(raw: Optional[str]) -> str:
    """Strip HTML tags, arrow symbols, and extra whitespace."""
    if not raw:
        return ""
    text = html.unescape(raw)
    text = re.sub(r"<[^>]+>", "", text)
    text = re.sub(r"[▶►▼◀▪■]", "", text)
    return re.sub(r"\s+", " ", text).strip()


def fold(text: str) -> str:
    """Normalize text for comparison: Turkish lowercase + strip diacritics (â -> a)."""
    low = turkish_lower(text)
    decomposed = unicodedata.normalize("NFD", low)
    stripped = "".join(c for c in decomposed if unicodedata.category(c) != "Mn")
    return unicodedata.normalize("NFC", stripped)


# ---------------------------------------------------------------------------
# Sense-level filtering
# ---------------------------------------------------------------------------

# Empty action/state templates such as "Çerezlenmek işi", "Üşümek durumu",
# "Çöktürme işini yaptırmak", "Çatıştırma işi yapılmak" (including causative/passive derivatives)
RE_ACTION_TEMPLATE = re.compile(
    r"^\S+(?:me|ma|mek|mak)\s+(?:işi|işini|işine|durumu|hâli|hali)\b", re.IGNORECASE,
)
# Roman-numeral homonym cross-reference such as "güç (I)"
RE_ROMAN_CROSSREF = re.compile(r"^\S+\s*\([IVXLC]+\)\.?$")
# State templates such as "Üniversiteli olma durumu", "Çift olma durumu"
RE_STATE_TEMPLATE = re.compile(
    r"^\S+(?:\s+\S+)?\s+(?:olma|olması|olmak)\s+(?:durumu|hâli|hali|işi)\b", re.IGNORECASE,
)
# Potential verb suffix: çözünebilmek, çuvallayabilmek
RE_POTENTIAL_VERB = re.compile(r"(?:abilmek|ebilmek)$", re.IGNORECASE)
# Accelerative verb suffix: salıvermek, acıkıvermek, çoğaltıvermek
RE_QUICK_VERB = re.compile(r"(?:[ıiuü]ver|[ae]yver)mek$", re.IGNORECASE)


def _common_prefix(a: str, b: str) -> int:
    n = 0
    for x, y in zip(a, b):
        if x != y:
            break
        n += 1
    return n


def clue_leaks_answer(headword: str, definition: str) -> bool:
    """
    Check whether a definition leaks the headword's stem
    (e.g., "çaldırmak" -> "Çalma işini yaptırmak", "çevrimsel" -> "Çevrimle ilgili").

    Criterion: a token in the definition shares a common prefix of >= 4 chars with
    the headword, or >= 3 chars covering at least 60% of the shorter word.
    The threshold is intentionally permissive because this is a warning flag rather
    than a filter; false positives only surface an extra reminder during generation.
    """
    folded_word = fold(headword)
    for token in re.findall(r"\w+", fold(definition)):
        prefix_len = _common_prefix(folded_word, token)
        if prefix_len >= 4 or (prefix_len >= 3 and prefix_len >= 0.6 * min(len(folded_word), len(token))):
            return True
    return False


def should_drop_sense(headword: str, definition: str) -> Optional[str]:
    """
    Return a rejection reason if the sense is unplayable, or None if playable.

    Only CONTENTLESS definitions are dropped. Definitions that leak the stem while
    carrying useful information are kept and flagged (see clue_leaks_answer), because
    clues are written during generation rather than copied verbatim.
    """
    if not definition:
        return "empty_definition"

    words = definition.rstrip(".").split()

    # Single-word synonym cross-reference (e.g., "çıngırdak -> çıngırak").
    if len(words) == 1 or RE_ROMAN_CROSSREF.match(definition):
        return "cross_reference"

    # Empty template ("Çerezlenmek işi" / "Çift olma durumu").
    # Dropped ONLY when the template's stem matches the headword itself.
    # Templates that do not leak the stem (e.g., "çekidüzen -> Düzenli olma durumu")
    # are kept because a valid clue can still be authored from them.
    if RE_ACTION_TEMPLATE.match(definition) or RE_STATE_TEMPLATE.match(definition):
        if clue_leaks_answer(headword, definition):
            return "empty_circular_definition"

    return None


def should_drop_entry(headword: str, is_proper: int) -> Optional[str]:
    """
    Entry-level filtering. Returns a rejection reason or None.

    NOTE: m.cogul_mu is intentionally NOT used. TDK marks Arabic broken plurals
    such as "ahlak", "ahbap", and "ahali" with this flag; they are valid game
    answers and filtering on it would discard 600+ good words.
    """
    if not headword:
        return "empty_headword"
    if is_proper == 1:
        return "proper_noun"
    if " " in headword:
        return "multiword"
    if not headword.isalpha():
        return "non_alpha"
    if headword[0] in ".-(\"'":
        return "idiom_template"
    if RE_POTENTIAL_VERB.search(headword):
        return "potential_verb"
    if RE_QUICK_VERB.search(headword):
        return "accelerative_verb"
    if len(headword) < 2:
        return "single_char"
    if len(headword) > 16:
        return "too_long"
    return None


# ---------------------------------------------------------------------------
# Recognizability estimate (PROXY score — not measured corpus frequency)
# ---------------------------------------------------------------------------

def estimate_recognizability(record: Dict) -> int:
    """
    Compute a 0-100 recognizability proxy score.

    Signals and rationale:
      + Example sentences provided -> word appears in literary/everyday usage
      + Forms compounds            -> established in the language ("ağız" has 60+)
      + Polysemous                 -> sense count correlates with usage frequency
      + Short                      -> shorter words are statistically more common
      - All senses archaic/dialect -> unfamiliar to general players
      - Specialist domain only     -> unfamiliar to general players
    """
    score = 30
    senses = record["anlamlar"]

    example_count = sum(len(s["ornekler"]) for s in senses)
    if example_count >= 1:
        score += 25
    if example_count >= 3:
        score += 10

    compound_count = len(record.get("birlesikler") or [])
    if compound_count >= 1:
        score += 15
    if compound_count >= 10:
        score += 10

    score += min(15, 5 * (len(senses) - 1))

    length = len(record["madde"])
    if length <= 6:
        score += 10
    elif length <= 8:
        score += 5
    elif length >= 12:
        score -= 10

    all_tags: List[Set[str]] = [set(s["ozellikler"]) for s in senses]
    if all_tags and all(tags & RARE_TAGS for tags in all_tags):
        score -= 30
    if all_tags and all(tags & DOMAIN_TAGS for tags in all_tags):
        score -= 15

    # If the primary sense was dropped, only secondary/distant senses remain.
    if record.get("ana_anlam_elendi"):
        score -= 15

    return max(0, min(100, score))


def difficulty_tier(score: int) -> int:
    """Map recognizability score to difficulty tier 1 (easy) - 3 (hard)."""
    if score >= 60:
        return 1
    if score >= 38:
        return 2
    return 3


def load_frequency_list(path: str) -> Dict[str, int]:
    """
    Read a frequency list from 'word<TAB>count' or 'word count' lines.
    If no count column is present, line order is used as rank.
    """
    freq: Dict[str, int] = {}
    with open(path, encoding="utf-8") as f:
        for rank, line in enumerate(f):
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            parts = re.split(r"[\t ]+", line)
            word = fold(parts[0])
            if len(parts) > 1 and parts[1].isdigit():
                freq[word] = max(freq.get(word, 0), int(parts[1]))
            else:
                freq.setdefault(word, max(1, 1_000_000 - rank))
    return freq


def difficulty_from_frequency(headword: str, freq: Dict[str, int], thresholds: List[int]) -> Optional[int]:
    count = freq.get(fold(headword))
    if count is None:
        return None
    if count >= thresholds[0]:
        return 1
    if count >= thresholds[1]:
        return 2
    return 3


# ---------------------------------------------------------------------------
# Database reader
# ---------------------------------------------------------------------------

class DictionaryRefiner:
    """Reads the TDK SQLite database and filters entries into playable candidates."""

    def __init__(self, db_path: str = DEFAULT_DB_FILE, example_limit: int = 3):
        if not os.path.exists(db_path):
            raise FileNotFoundError(
                f"Dictionary database not found: {db_path}\n"
                f"Run 'python tools/tdk_extractor.py --dump' first to download it."
            )
        self.db_path = db_path
        self.example_limit = example_limit
        self.rejection_counts: Counter = Counter()
        self.rejected: List[Dict] = []

    def _fetch_examples(self, conn) -> Dict[int, List[str]]:
        """Map anlam_id -> example sentences."""
        cur = conn.cursor()
        cur.execute("SELECT anlam_id, ornek FROM ornek ORDER BY anlam_id, ornek_sira")
        examples_by_sense: Dict[int, List[str]] = defaultdict(list)
        for sense_id, example in cur:
            if len(examples_by_sense[sense_id]) >= self.example_limit:
                continue
            cleaned = clean_text(example)
            if cleaned:
                examples_by_sense[sense_id].append(cleaned)
        return examples_by_sense

    def _fetch_tags(self, conn) -> Dict[int, List[str]]:
        """Map anlam_id -> tag names, preserving sense-level tag bindings."""
        cur = conn.cursor()
        cur.execute(
            """SELECT ao.anlam_id, o.tam_adi
               FROM anlam_ozellik ao
               JOIN ozellik o ON o.ozellik_id = ao.ozellik_id"""
        )
        tags_by_sense: Dict[int, Set[str]] = defaultdict(set)
        for sense_id, full_name in cur:
            cleaned = clean_text(full_name)
            if cleaned:
                tags_by_sense[sense_id].add(cleaned)
        return {k: sorted(v) for k, v in tags_by_sense.items()}

    def build_records(self, target_letter: Optional[str] = None) -> List[Dict]:
        conn = sqlite3.connect(self.db_path)
        print("[*] Reading auxiliary tables (ornek, anlam_ozellik)...")
        examples_map = self._fetch_examples(conn)
        tags_map = self._fetch_tags(conn)

        print("[*] Processing dictionary entries...")
        cur = conn.cursor()
        cur.execute(
            """SELECT m.madde_id, m.madde, m.kac, m.ozel_mi, m.cogul_mu,
                      m.lisan, m.telaffuz, m.birlesikler,
                      a.anlam_id, a.anlam_sira, a.anlam
               FROM madde m
               LEFT JOIN anlam a ON a.madde_id = m.madde_id
               ORDER BY m.madde_id, a.anlam_sira"""
        )

        raw_entries: Dict[int, Dict] = {}
        rejected_entry_ids: Set[int] = set()

        for (mid, raw_headword, homonym_no, is_proper, _is_plural, origin, pronunciation,
             compounds, sense_id, sense_order, raw_sense) in cur:
            if mid in rejected_entry_ids:
                continue

            headword = clean_text(raw_headword)
            if mid not in raw_entries:
                reason = should_drop_entry(headword, is_proper or 0)
                if reason:
                    rejected_entry_ids.add(mid)
                    self.rejection_counts[reason] += 1
                    if headword and headword.isalpha() and " " not in headword:
                        self._record_rejected(headword, reason, None)
                    continue

                letter = turkish_lower(headword)[0]
                if target_letter and letter != target_letter:
                    rejected_entry_ids.add(mid)
                    continue

                raw_entries[mid] = {
                    "madde": headword,
                    "madde_id": mid,
                    "esses_no": homonym_no or 0,
                    "harf": letter,
                    "koken": clean_text(origin) or None,
                    "telaffuz": clean_text(pronunciation) or None,
                    "birlesikler": [
                        b.strip() for b in (compounds or "").split(",") if b.strip()
                    ],
                    "anlamlar": [],
                    "ana_anlam_elendi": False,
                }

            if not sense_id or not raw_sense:
                continue

            definition = clean_text(raw_sense)
            reason = should_drop_sense(raw_entries[mid]["madde"], definition)
            if reason:
                self.rejection_counts[reason] += 1
                self._record_rejected(raw_entries[mid]["madde"], reason, definition)
                if sense_order == 1:
                    raw_entries[mid]["ana_anlam_elendi"] = True
                continue

            raw_entries[mid]["anlamlar"].append({
                "sira": sense_order,
                "anlam": definition,
                "ozellikler": tags_map.get(sense_id, []),
                "ornekler": examples_map.get(sense_id, []),
                # True when the definition contains the headword's stem; clue generation
                # must avoid reusing this stem so it does not leak the answer.
                "cevap_siziyor": clue_leaks_answer(raw_entries[mid]["madde"], definition),
            })

        conn.close()

        records = []
        for rec in raw_entries.values():
            if not rec["anlamlar"]:
                self.rejection_counts["all_senses_dropped"] += 1
                self._record_rejected(rec["madde"], "all_senses_dropped", None)
                continue
            rec["uzunluk"] = len(rec["madde"])
            rec["taninirlik"] = estimate_recognizability(rec)
            rec["zorluk"] = difficulty_tier(rec["taninirlik"])
            rec["zorluk_kaynak"] = "tahmin"
            records.append(rec)

        print(f"[+] Playable candidate entries: {len(records)}")
        return records

    def _record_rejected(self, headword: str, reason: str, definition: Optional[str]):
        if len(self.rejected) < 200_000:
            self.rejected.append({"headword": headword, "reason": reason, "definition": definition})


# ---------------------------------------------------------------------------
# Output & reporting
# ---------------------------------------------------------------------------

def update_difficulties_with_frequency(records: List[Dict], freq: Dict[str, int]) -> int:
    """Override difficulty tiers for entries present in a measured frequency list."""
    counts = sorted(freq.values(), reverse=True)
    if not counts:
        return 0
    thresholds = [
        counts[int(len(counts) * 0.15)],   # top 15% -> easy
        counts[int(len(counts) * 0.50)],   # top 50% -> medium
    ]
    updated = 0
    for rec in records:
        tier = difficulty_from_frequency(rec["madde"], freq, thresholds)
        if tier is not None:
            rec["zorluk"] = tier
            rec["zorluk_kaynak"] = "frekans"
            updated += 1
    return updated


def write_by_letter(records: List[Dict], output_dir: str) -> Dict[str, int]:
    os.makedirs(output_dir, exist_ok=True)
    groups: Dict[str, List[Dict]] = defaultdict(list)
    for rec in records:
        groups[rec["harf"]].append(rec)

    counts = {}
    for letter, items in groups.items():
        # Highest recognizability first so clue generation consumes the best words first
        items.sort(key=lambda x: (-x["taninirlik"], x["madde"]))
        out_path = os.path.join(output_dir, f"{letter}.jsonl")
        with open(out_path, "w", encoding="utf-8") as f:
            for item in items:
                f.write(json.dumps(item, ensure_ascii=False) + "\n")
        counts[letter] = len(items)
    return counts


def write_rejected(rejected: List[Dict], output_dir: str):
    """Write rejected entries with their rejection reasons for auditability."""
    target_dir = os.path.join(output_dir, REJECT_SUBDIR)
    os.makedirs(target_dir, exist_ok=True)
    groups: Dict[str, List[Dict]] = defaultdict(list)
    for item in rejected:
        if item["headword"]:
            groups[turkish_lower(item["headword"])[0]].append(item)
    for letter, items in groups.items():
        if letter not in TR_ALPHABET:
            continue
        with open(os.path.join(target_dir, f"{letter}.jsonl"), "w", encoding="utf-8") as f:
            for item in items:
                f.write(json.dumps(item, ensure_ascii=False) + "\n")


def write_report(
    records: List[Dict],
    counts: Dict[str, int],
    rejection_counts: Counter,
    output_dir: str,
    frequency_used: bool,
    target_letter: Optional[str] = None,
):
    difficulty_dist: Dict[str, Counter] = defaultdict(Counter)
    for rec in records:
        difficulty_dist[rec["harf"]][rec["zorluk"]] += 1

    # When processing a single letter, do not pad the table with zeros for the other 25 letters
    if target_letter:
        scope = [target_letter]
    else:
        scope = [ch for ch in TR_ALPHABET if ch not in EXCLUDED_LETTERS]
    total = sum(counts.get(ch, 0) for ch in scope)

    print("\n" + "=" * 74)
    print("REFINED POOL — PLAYABLE CANDIDATES PER LETTER")
    print("=" * 74)
    # Each game asks one question per letter; the easy pool size approximates
    # how many games that letter can supply without repetition.
    print(f"{'LETTER':^6}|{'TOTAL':^9}|{'EASY':^8}|{'MEDIUM':^8}|{'HARD':^8}|{'GAME CAPACITY':^18}")
    print("-" * 74)
    at_risk = []
    for letter in scope:
        n = counts.get(letter, 0)
        dist = difficulty_dist[letter]
        easy = dist[1]
        if easy < 100:
            status = f"{easy} games (SHALLOW)"
            at_risk.append((letter, easy))
        else:
            status = f"{easy} games"
        print(f"{turkish_upper(letter)}/{letter:^4}|{n:^9}|{easy:^8}|{dist[2]:^8}|{dist[3]:^8}|{status:^18}")
    print("=" * 74)
    print(f"Total in-scope playable candidates: {total}")
    print(f"Difficulty source: {'measured frequency list' if frequency_used else 'HEURISTIC (proxy score)'}")

    leaking_count = sum(1 for rec in records if any(s["cevap_siziyor"] for s in rec["anlamlar"]))
    print(
        f"Entries with stem-leaking definitions: {leaking_count} "
        f"({leaking_count / len(records) * 100:.1f}%) — kept and flagged; "
        f"clue generation must avoid reusing that stem"
    )

    if at_risk:
        print("\n[!] Letters with fewer than 100 easy candidates. Long term, these")
        print("    letters will need medium-tier words or external sources:")
        for letter, easy in sorted(at_risk, key=lambda x: x[1]):
            print(f"      {turkish_upper(letter)}/{letter}: {easy} easy candidates")

    print("\n" + "-" * 74)
    print("REJECTION REASONS")
    print("-" * 74)
    for reason, count in rejection_counts.most_common():
        print(f"  {reason:<32}{count:>8}")

    report = {
        "in_scope_total": total,
        "letter_counts": counts,
        "difficulty_distribution": {ch: dict(c) for ch, c in difficulty_dist.items()},
        "rejection_counts": dict(rejection_counts),
        "difficulty_source": "frequency" if frequency_used else "heuristic",
    }
    with open(os.path.join(output_dir, REPORT_FILE), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    print(f"\n[+] Report written: {os.path.join(output_dir, REPORT_FILE)}")


def show_samples(records: List[Dict], count: int):
    print("\n" + "=" * 74)
    print(f"{count} RANDOM SAMPLES FROM OUTPUT (for manual inspection)")
    print("=" * 74)
    for rec in random.sample(records, min(count, len(records))):
        s0 = rec["anlamlar"][0]
        print(f"\n  {rec['madde']}  (difficulty {rec['zorluk']}, recognizability {rec['taninirlik']})")
        print(f"    tags      : {', '.join(s0['ozellikler']) or '-'}")
        print(f"    definition: {s0['anlam'][:90]}")
        if s0["ornekler"]:
            print(f"    example   : {s0['ornekler'][0][:90]}")
        if rec["koken"]:
            print(f"    origin    : {rec['koken']}")


def show_rejected(rejected: List[Dict], count: int, letter: Optional[str]):
    pool = [e for e in rejected if not letter or turkish_lower(e["headword"] or " ")[0] == letter]
    print("\n" + "=" * 74)
    print(f"{count} RANDOM REJECTED SAMPLES (check filter aggressiveness)")
    print("=" * 74)
    for item in random.sample(pool, min(count, len(pool))):
        line = f"  [{item['reason']:<26}] {item['headword']}"
        if item["definition"]:
            line += f"  ->  {item['definition'][:55]}"
        print(line)


# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(
        description="Refine raw TDK dictionary entries into a playable candidate pool."
    )
    parser.add_argument("--letter", type=str, help="Process only this letter (e.g., ç)")
    parser.add_argument("--db", type=str, default=DEFAULT_DB_FILE, help="Path to TDK SQLite database")
    parser.add_argument("--output-dir", type=str, default=DEFAULT_OUTPUT_DIR, help="Output directory")
    parser.add_argument("--example-limit", type=int, default=3, help="Max example sentences per sense")
    parser.add_argument(
        "--frequency",
        type=str,
        help="Frequency list ('word<TAB>count'). Overrides heuristic difficulty tiers.",
    )
    parser.add_argument("--sample", type=int, default=0, help="Show N random records from output")
    parser.add_argument("--rejected-sample", type=int, default=0, help="Show N random rejected records")
    parser.add_argument("--seed", type=int, default=None, help="Random seed for sampling")
    args = parser.parse_args()

    if args.seed is not None:
        random.seed(args.seed)

    target_letter = turkish_lower(args.letter.strip())[0] if args.letter else None
    if target_letter and target_letter in EXCLUDED_LETTERS:
        print(f"[!] '{target_letter}' is outside the game alphabet, processing anyway.")

    refiner = DictionaryRefiner(db_path=args.db, example_limit=args.example_limit)
    records = refiner.build_records(target_letter=target_letter)

    if not records:
        print("[!] No records produced.")
        return

    frequency_used = False
    if args.frequency:
        if os.path.exists(args.frequency):
            freq = load_frequency_list(args.frequency)
            matched = update_difficulties_with_frequency(records, freq)
            frequency_used = True
            print(
                f"[+] Applied frequency list: {matched}/{len(records)} entries matched "
                f"(unmatched entries kept heuristic score)."
            )
        else:
            print(f"[!] Frequency file not found: {args.frequency} — using heuristic.")

    counts = write_by_letter(records, args.output_dir)
    write_rejected(refiner.rejected, args.output_dir)
    write_report(
        records,
        counts,
        refiner.rejection_counts,
        args.output_dir,
        frequency_used,
        target_letter,
    )

    if args.sample:
        show_samples(records, args.sample)
    if args.rejected_sample:
        show_rejected(refiner.rejected, args.rejected_sample, target_letter)


if __name__ == "__main__":
    main()
