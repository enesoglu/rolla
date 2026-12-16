"""
Open English WordNet Refiner
Prepares a playable English candidate pool for Rolla from raw WordNet dumps.

Features:
1. Refines raw data/en/wn_raw/{letter}.jsonl into playable candidate pools.
2. Output: data/en/wn_clean/{letter}.jsonl and data/en/wn_clean/_rejected/{letter}.jsonl.
3. Two-level filtering:
   - Sense level: circular, cross_reference, too_technical (zipf < 3.0), gloss_too_long, offensive
   - Lemma level: capitalized, too_rare (zipf < 2.0), non_alpha, abbreviation, adverb, compound_adjective, offensive, no_sense_left
4. answer_leaks detection (common prefix >= 4, related_forms match, morphy base-form match).
5. Frequency-based difficulty (1-3) and recognizability (0-100) scoring.
6. Reporting: _report.json, letter summary table, rejection counts, and Zipf histogram.
"""

import argparse
import json
import os
import random
import re
import sys
from collections import Counter, defaultdict
from typing import Dict, List, Optional, Tuple

# Ensure UTF-8 output support on Windows consoles
if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from wn._db import connect

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
DATA_DIR = os.path.join(PROJECT_ROOT, "data")
EN_DATA_DIR = os.path.join(DATA_DIR, "en")
DEFAULT_RAW_DIR = os.path.join(EN_DATA_DIR, "wn_raw")
DEFAULT_OUTPUT_DIR = os.path.join(EN_DATA_DIR, "wn_clean")
REJECT_SUBDIR = "_rejected"
REPORT_FILE = "_report.json"

EN_ALPHABET = [c for c in "abcdefghijklmnopqrstuvwxyz" if c != "x"]
IN_SCOPE_SET = set(EN_ALPHABET)

DEFAULT_MIN_ZIPF = 2.0
DEFAULT_DIFF_CUTS = (3.8, 2.8)

CONCRETE_LEXNAMES = {
    "noun.artifact", "noun.animal", "noun.food", "noun.plant",
    "noun.body", "noun.person", "noun.object", "noun.substance",
}
ABSTRACT_OR_ADJ_LEXNAMES = {
    "noun.cognition", "noun.attribute", "noun.state", "noun.relation",
    "noun.linkdef", "noun.communication", "adj.all",
}

TECHNICAL_LEXNAMES = {"noun.plant", "noun.animal", "noun.substance"}
HARD_OFFENSIVE_TAGS = {"vulgarism", "ethnic slur", "obscenity"}
ALL_OFFENSIVE_TAGS = {"vulgarism", "ethnic slur", "obscenity", "disparagement"}

# Empty / circular definition prefixes
RE_CIRCULAR_PREFIXES = (
    re.compile(r"^(?:the\s+)?(?:act|process|action|practice)\s+of\b", re.IGNORECASE),
    re.compile(r"^(?:the\s+)?(?:state|condition|quality)\s+of\s+(?:being\s+)?\b", re.IGNORECASE),
    re.compile(r"^(?:of\s+or\s+relating\s+to|relating\s+to|pertaining\s+to|characteristic\s+of|resembling)\b", re.IGNORECASE),
    re.compile(r"^(?:make\s+or\s+cause\s+to\s+be|cause\s+to\s+become)\b", re.IGNORECASE),
)


class MorphologyHelper:
    """Caches irregular inflection mappings from the WordNet SQLite database."""

    def __init__(self):
        self.exceptions: Dict[str, str] = {}
        self._load()

    def _load(self):
        try:
            conn = connect()
            cur = conn.cursor()
            cur.execute("""
                SELECT f1.form, f0.form
                FROM forms f1
                JOIN forms f0 ON f1.entry_rowid = f0.entry_rowid
                WHERE f1.rank > 0 AND f0.rank = 0
            """)
            for irregular, base in cur.fetchall():
                self.exceptions[irregular.lower()] = base.lower()
        except Exception as e:
            print(f"[!] Failed to load morphology cache: {e}")

    def base_form(self, word: str) -> str:
        w_low = word.lower()
        return self.exceptions.get(w_low, w_low)


_morphy_helper: Optional[MorphologyHelper] = None


def get_morphy_helper() -> MorphologyHelper:
    global _morphy_helper
    if _morphy_helper is None:
        _morphy_helper = MorphologyHelper()
    return _morphy_helper


def check_answer_leaks(lemma: str, related_forms: List[str], gloss: str) -> bool:
    """
    Check whether a gloss leaks the answer's stem:
    1. Common prefix >= 4 characters (hammer / hammering)
    2. Any entry from related_forms appears in the gloss
    3. Any word in the gloss reduces via morphy to the lemma (mice -> mouse, ran -> run)
    """
    lemma_low = lemma.lower()
    gloss_low = gloss.lower()
    words = re.findall(r"\w+", gloss_low)

    # 1. Common prefix >= 4 characters
    if len(lemma_low) >= 4:
        for w in words:
            if len(w) >= 4:
                prefix_len = 0
                for c1, c2 in zip(lemma_low, w):
                    if c1 == c2:
                        prefix_len += 1
                    else:
                        break
                if prefix_len >= 4:
                    return True

    # 2. related_forms match
    word_set = set(words)
    for rf in related_forms:
        rf_low = rf.lower()
        if " " in rf_low:
            if rf_low in gloss_low:
                return True
        else:
            if rf_low in word_set:
                return True

    # 3. Morphy base-form match
    helper = get_morphy_helper()
    for w in words:
        base = helper.base_form(w)
        if base == lemma_low:
            return True

    return False


def sense_rejection_reason(lemma: str, related_forms: List[str], sense: Dict, zipf: float) -> Optional[str]:
    """Return a rejection reason if the sense is unplayable, or None if playable."""
    gloss = (sense.get("gloss") or "").strip()
    if not gloss:
        return "cross_reference"

    words = re.findall(r"\w+", gloss)
    if len(words) < 3:
        return "cross_reference"

    # 1. offensive: drop senses tagged with slurs/vulgarity/disparagement
    domains = [d.lower() for d in sense.get("domains", [])]
    if any(d in ALL_OFFENSIVE_TAGS for d in domains):
        return "offensive"

    # 2. circular: empty template containing the lemma or a derivative
    is_circular_template = any(pattern.search(gloss) for pattern in RE_CIRCULAR_PREFIXES)
    if is_circular_template:
        words_low = [w.lower() for w in words]
        lemma_low = lemma.lower()
        rf_set = {rf.lower() for rf in related_forms}
        contains_lemma = (lemma_low in words_low) or any(rf in words_low for rf in rf_set)
        if not contains_lemma and len(lemma_low) >= 4:
            contains_lemma = any(w.startswith(lemma_low[:4]) for w in words_low)
        if contains_lemma and len(words) <= 8:
            return "circular"

    # 3. too_technical: technical lexname with Zipf < 3.0
    lexname = sense.get("lexname") or ""
    if lexname in TECHNICAL_LEXNAMES and zipf < 3.0:
        return "too_technical"

    # 4. gloss_too_long: longer than 30 words and cannot be split on a semicolon
    if len(words) > 30:
        if ";" in gloss:
            first_part = gloss.split(";")[0].strip()
            first_words = re.findall(r"\w+", first_part)
            if len(first_words) > 30:
                return "gloss_too_long"
        else:
            return "gloss_too_long"

    return None


def lemma_rejection_reason(rec: Dict, min_zipf: float) -> Optional[str]:
    """Lemma-level filtering. Returns a rejection reason or None."""
    lemma = rec["lemma"]
    pos = rec.get("pos", "")
    if not lemma:
        return "non_alpha"

    # 1. abbreviation: all-uppercase or shorter than 2 chars
    if lemma.isupper() or len(lemma) < 2:
        return "abbreviation"

    # 2. non_alpha: contains digits, dots, or slashes
    if any(c in lemma for c in "0123456789./\\"):
        return "non_alpha"

    # 3. capitalized: drop proper/capitalized lemmas unconditionally
    if lemma[0].isupper():
        return "capitalized"

    # 4. adverb: adverbs are out of scope
    if pos == "r":
        return "adverb"

    # 5. compound_adjective: multiword or hyphenated adjectives
    if pos in ("a", "s") and (rec.get("multiword", False) or "-" in lemma):
        return "compound_adjective"

    # 6. too_rare: zipf < min_zipf
    if rec["zipf"] < min_zipf:
        return "too_rare"

    # 7. offensive: entries carrying hard offensive tags are dropped outright
    senses = rec.get("senses", [])
    for s in senses:
        for d in s.get("domains", []):
            if d.lower() in HARD_OFFENSIVE_TAGS:
                return "offensive"

    return None


def calculate_recognizability(
    zipf: float,
    multiword: bool,
    lemma_len: int,
    sense_count: int,
    main_sense_dropped: bool,
    lexnames: List[str],
) -> int:
    score = (zipf - 1.5) / 5.5 * 100.0

    if multiword:
        score -= 10
    if lemma_len > 12:
        score -= 10
    if sense_count > 3:
        score += 5
    if main_sense_dropped:
        score -= 15

    # Concreteness bonus/penalty
    if any(lx in CONCRETE_LEXNAMES for lx in lexnames):
        score += 15
    elif any(lx in ABSTRACT_OR_ADJ_LEXNAMES for lx in lexnames):
        score -= 15

    return max(0, min(100, round(score)))


def calculate_difficulty(zipf: float, cuts: Tuple[float, float]) -> int:
    high_cut, mid_cut = cuts
    if zipf >= high_cut:
        return 1
    if zipf >= mid_cut:
        return 2
    return 3


class WnRefiner:
    """Filters raw WordNet JSONL dumps into playable English candidate pools."""

    def __init__(
        self,
        raw_dir: str = DEFAULT_RAW_DIR,
        output_dir: str = DEFAULT_OUTPUT_DIR,
        min_zipf: float = DEFAULT_MIN_ZIPF,
        difficulty_cuts: Tuple[float, float] = DEFAULT_DIFF_CUTS,
    ):
        self.raw_dir = raw_dir
        self.output_dir = output_dir
        self.min_zipf = min_zipf
        self.difficulty_cuts = difficulty_cuts

        self.rejection_counter: Counter = Counter()
        self.rejected_records: List[Dict] = []

    def refine_record(self, raw_rec: Dict) -> Tuple[Optional[Dict], Optional[str]]:
        lemma_reason = lemma_rejection_reason(raw_rec, self.min_zipf)
        if lemma_reason:
            return None, lemma_reason

        lemma = raw_rec["lemma"]
        related_forms = raw_rec.get("related_forms", [])
        zipf = raw_rec["zipf"]

        raw_senses = raw_rec.get("senses", [])
        surviving_senses = []
        main_sense_dropped = False

        for s in raw_senses:
            reason = sense_rejection_reason(lemma, related_forms, s, zipf)
            if reason:
                self.rejection_counter[reason] += 1
                if s.get("rank") == 1:
                    main_sense_dropped = True
                continue

            gloss = s.get("gloss", "").strip()
            words = re.findall(r"\w+", gloss)
            if len(words) > 30 and ";" in gloss:
                gloss = gloss.split(";")[0].strip()

            leaks = check_answer_leaks(lemma, related_forms, gloss)

            surviving_senses.append({
                "rank": len(surviving_senses) + 1,
                "gloss": gloss,
                "examples": s.get("examples", []),
                "lexname": s.get("lexname", ""),
                "domains": s.get("domains", []),
                "answer_leaks": leaks,
            })

        if not surviving_senses:
            return None, "no_sense_left"

        clean_lemma_len = len(re.sub(r"[\s_]+", "", lemma))
        lexnames = [s.get("lexname", "") for s in surviving_senses]
        recog = calculate_recognizability(
            zipf=zipf,
            multiword=raw_rec["multiword"],
            lemma_len=clean_lemma_len,
            sense_count=len(surviving_senses),
            main_sense_dropped=main_sense_dropped,
            lexnames=lexnames,
        )
        diff = calculate_difficulty(zipf, self.difficulty_cuts)

        clean_rec = {
            "lemma": lemma,
            "entry_id": raw_rec["entry_id"],
            "wn_id": raw_rec["wn_id"],
            "pos": raw_rec["pos"],
            "multiword": raw_rec["multiword"],
            "senses": surviving_senses,
            "related_forms": related_forms,
            "zipf": zipf,
            "recognizability": recog,
            "difficulty": diff,
            "difficulty_source": "frequency",
            "merged_pos": [],
        }
        return clean_rec, None

    def process_letter(self, letter: str) -> List[Dict]:
        target_char = letter.lower()
        raw_file = os.path.join(self.raw_dir, f"{target_char}.jsonl")
        if not os.path.exists(raw_file):
            print(f"[!] Raw file not found: {raw_file}")
            return []

        print(f"[*] Refining letter '{target_char}': {raw_file}")
        refined_by_lemma: Dict[str, List[Dict]] = defaultdict(list)
        letter_rejected: List[Dict] = []

        with open(raw_file, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                raw_rec = json.loads(line)
                clean_rec, reason = self.refine_record(raw_rec)
                if clean_rec:
                    refined_by_lemma[clean_rec["lemma"]].append(clean_rec)
                else:
                    self.rejection_counter[reason] += 1
                    rej = {
                        "lemma": raw_rec.get("lemma"),
                        "entry_id": raw_rec.get("entry_id"),
                        "wn_id": raw_rec.get("wn_id"),
                        "reason": reason,
                        "zipf": raw_rec.get("zipf"),
                    }
                    letter_rejected.append(rej)
                    self.rejected_records.append(rej)

        # Deduplicate to one record per lemma:
        # 1. Prefer noun ('n') if available
        # 2. Otherwise highest recognizability
        # 3. Tie-break by number of senses
        refined: List[Dict] = []
        for _lemma, candidates in refined_by_lemma.items():
            if len(candidates) == 1:
                cand = candidates[0]
                cand["merged_pos"] = []
                refined.append(cand)
            else:
                def sort_key(c):
                    is_n = 1 if c["pos"] == "n" else 0
                    return (is_n, c["recognizability"], len(c["senses"]))

                sorted_cands = sorted(candidates, key=sort_key, reverse=True)
                winner = sorted_cands[0]
                dropped = sorted_cands[1:]

                winner["merged_pos"] = [d["wn_id"] for d in dropped]
                refined.append(winner)

                for d in dropped:
                    self.rejection_counter["duplicate_lemma"] += 1
                    rej = {
                        "lemma": d.get("lemma"),
                        "entry_id": d.get("entry_id"),
                        "wn_id": d.get("wn_id"),
                        "reason": "duplicate_lemma",
                        "zipf": d.get("zipf"),
                    }
                    letter_rejected.append(rej)
                    self.rejected_records.append(rej)

        refined.sort(key=lambda r: (-r["recognizability"], r["lemma"]))

        os.makedirs(self.output_dir, exist_ok=True)
        out_file = os.path.join(self.output_dir, f"{target_char}.jsonl")
        with open(out_file, "w", encoding="utf-8") as f:
            for rec in refined:
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")

        rej_dir = os.path.join(self.output_dir, REJECT_SUBDIR)
        os.makedirs(rej_dir, exist_ok=True)
        rej_file = os.path.join(rej_dir, f"{target_char}.jsonl")
        with open(rej_file, "w", encoding="utf-8") as f:
            for rec in letter_rejected:
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")

        print(f"[+] Completed '{target_char}': {len(refined)} candidates kept, {len(letter_rejected)} rejected.")
        return refined

    def process_all(self) -> Dict[str, List[Dict]]:
        all_refined: Dict[str, List[Dict]] = {}
        for char in EN_ALPHABET:
            recs = self.process_letter(char)
            all_refined[char] = recs
        return all_refined

    def generate_report(self, all_refined: Dict[str, List[Dict]], target_letter: Optional[str] = None):
        total_candidates = sum(len(recs) for recs in all_refined.values())
        diff_distribution: Dict[str, Counter] = defaultdict(Counter)
        all_zipfs: List[float] = []
        leaks_count = 0
        total_senses = 0

        for letter, recs in all_refined.items():
            for r in recs:
                diff_distribution[letter][r["difficulty"]] += 1
                all_zipfs.append(r["zipf"])
                for s in r["senses"]:
                    total_senses += 1
                    if s.get("answer_leaks"):
                        leaks_count += 1

        zipf_hist: Counter = Counter()
        for z in all_zipfs:
            bucket_low = int(z * 2) / 2.0
            bucket_high = bucket_low + 0.5
            zipf_hist[f"{bucket_low:.1f}-{bucket_high:.1f}"] += 1

        scope = [target_letter] if target_letter else EN_ALPHABET

        print("\n" + "=" * 74)
        print("REFINED POOL — PLAYABLE CANDIDATES PER LETTER")
        print("=" * 74)
        print(f"{'LETTER':^6}|{'TOTAL':^9}|{'EASY':^8}|{'MEDIUM':^8}|{'HARD':^8}|{'STATUS / POOL':^20}")
        print("-" * 74)

        low_count_letters = []
        for char in scope:
            recs = all_refined.get(char, [])
            n = len(recs)
            d = diff_distribution[char]
            easy = d[1]
            if n < 300:
                status = f"{n} cand (CRITICAL <300)"
                low_count_letters.append((char, n))
            elif easy < 100:
                status = f"{easy} easy (SHALLOW)"
            else:
                status = f"{easy} easy (OK)"
            print(f"{char.upper()}/{char:^4}|{n:^9}|{easy:^8}|{d[2]:^8}|{d[3]:^8}|{status:^20}")

        print("=" * 74)
        print(f"Total in-scope playable candidates: {total_candidates}")
        leaks_pct = (leaks_count / total_senses * 100) if total_senses > 0 else 0.0
        print(f"Stem-leaking senses (answer_leaks): {leaks_pct:.1f}% ({leaks_count}/{total_senses})")

        if low_count_letters:
            print("\n[!] Letters with fewer than 300 candidates:")
            for char, count in sorted(low_count_letters, key=lambda x: x[1]):
                print(f"      {char.upper()}/{char}: {count} candidates")

        print("\n" + "-" * 74)
        print("REJECTION REASONS DISTRIBUTION")
        print("-" * 74)
        total_rejections = sum(self.rejection_counter.values())
        for reason, count in self.rejection_counter.most_common():
            pct = (count / total_rejections * 100) if total_rejections > 0 else 0.0
            print(f"  {reason:<28} {count:>8} ({pct:.1f}%)")

        print("\n" + "-" * 74)
        print("ZIPF HISTOGRAM (0.5 Buckets)")
        print("-" * 74)
        for bucket in sorted(zipf_hist.keys()):
            count = zipf_hist[bucket]
            bar = "#" * min(50, count // 20)
            print(f"  {bucket:<12}: {count:>6} {bar}")

        report = {
            "total_candidates": total_candidates,
            "candidate_counts": {c: len(all_refined.get(c, [])) for c in scope},
            "difficulty_distribution": {c: dict(diff_distribution[c]) for c in scope},
            "rejection_reasons": dict(self.rejection_counter),
            "answer_leaks_ratio": round(leaks_pct / 100.0, 4),
            "zipf_histogram": dict(zipf_hist),
            "min_zipf": self.min_zipf,
            "difficulty_cuts": list(self.difficulty_cuts),
        }
        os.makedirs(self.output_dir, exist_ok=True)
        report_file = os.path.join(self.output_dir, REPORT_FILE)
        with open(report_file, "w", encoding="utf-8") as f:
            json.dump(report, f, indent=2, ensure_ascii=False)
        print(f"\n[+] Report written: {report_file}\n")


def print_samples(records: List[Dict], count: int):
    print("\n" + "=" * 74)
    print(f"{count} SAMPLE RECORDS FROM POOL (inspect recognizability & quality)")
    print("=" * 74)
    if not records:
        print("  No records.")
        return
    step = max(1, len(records) // count)
    samples = [records[i * step] for i in range(min(count, len(records)))]
    for i, rec in enumerate(samples, 1):
        s0 = rec["senses"][0]
        print(
            f"\n  [{i}] {rec['lemma']} "
            f"(difficulty: {rec['difficulty']}, recognizability: {rec['recognizability']}, zipf: {rec['zipf']})"
        )
        print(f"      sense ({s0['lexname']}): {s0['gloss'][:80]}")
        if s0.get("examples"):
            print(f"      example: {s0['examples'][0][:80]}")
        print(f"      stem leak: {'YES (answer_leaks)' if s0['answer_leaks'] else 'NO'}")


def print_rejected_samples(rejected: List[Dict], count: int):
    print("\n" + "=" * 74)
    print(f"{count} RANDOM REJECTED SAMPLES (check filter aggressiveness)")
    print("=" * 74)
    if not rejected:
        print("  No rejected records.")
        return
    samples = random.sample(rejected, min(count, len(rejected)))
    for i, rej in enumerate(samples, 1):
        print(f"  [{i}] [{rej['reason']:<16}] {rej['lemma']} (zipf={rej.get('zipf', '-')})")


def inspect_word(word: str, refiner: WnRefiner, raw_dir: str):
    word_low = word.strip().lower()
    first_c = word_low[0] if word_low else ""

    if first_c not in IN_SCOPE_SET:
        print(f"[*] '{word}' ({first_c.upper()}/{first_c}) is OUT OF SCOPE (_out_of_scope).")
        return

    raw_file = os.path.join(raw_dir, f"{first_c}.jsonl")
    found_any = False
    if os.path.exists(raw_file):
        with open(raw_file, "r", encoding="utf-8") as f:
            for line in f:
                rec = json.loads(line)
                if rec["lemma"].lower() == word_low:
                    found_any = True
                    clean_rec, reason = refiner.refine_record(rec)
                    if clean_rec:
                        print(f"[+] '{word}' ({rec['wn_id']}) -> ACCEPTED IN PLAYABLE POOL")
                        print(json.dumps(clean_rec, indent=2, ensure_ascii=False))
                    else:
                        print(f"[-] '{word}' ({rec['wn_id']}) -> REJECTED. Reason: '{reason}'")
                        print(f"    Raw zipf={rec['zipf']}, capitalized={rec['capitalized']}, pos={rec['pos']}")
                        for s in rec.get("senses", []):
                            s_reason = sense_rejection_reason(
                                rec["lemma"], rec.get("related_forms", []), s, rec["zipf"]
                            )
                            status = f"REJECTED: {s_reason}" if s_reason else "PASSED"
                            print(f"    Sense {s['rank']} ({s['lexname']}): {s['gloss'][:60]} -> {status}")

    if not found_any:
        oos_file = os.path.join(raw_dir, "_out_of_scope.jsonl")
        if os.path.exists(oos_file):
            with open(oos_file, "r", encoding="utf-8") as f:
                for line in f:
                    rec = json.loads(line)
                    if rec["lemma"].lower() == word_low:
                        print(f"[*] '{word}' ({rec['wn_id']}) -> IN OUT-OF-SCOPE FILE (_out_of_scope.jsonl)")
                        return
        # Fall back to live WordNet lookup
        if PROJECT_ROOT not in sys.path:
            sys.path.insert(0, PROJECT_ROOT)
        from tools.wn_extractor import WnExtractor
        ext = WnExtractor(output_dir=raw_dir)
        matching = ext.ew.words(word.strip())
        if matching:
            for w in matching:
                raw_rec = ext.extract_word_record(w)
                clean_rec, reason = refiner.refine_record(raw_rec)
                if clean_rec:
                    print(f"[+] '{word}' ({raw_rec['wn_id']}) -> ACCEPTED IN PLAYABLE POOL")
                    print(json.dumps(clean_rec, indent=2, ensure_ascii=False))
                else:
                    print(f"[-] '{word}' ({raw_rec['wn_id']}) -> REJECTED. Reason: '{reason}'")
            return
        print(f"[?] '{word}' not found.")


def main():
    parser = argparse.ArgumentParser(description="Refine raw WordNet dumps into a playable candidate pool")
    parser.add_argument("--letter", type=str, help="Process only this letter (e.g., h)")
    parser.add_argument("--raw-dir", type=str, default=DEFAULT_RAW_DIR, help="Raw input directory")
    parser.add_argument("--output-dir", type=str, default=DEFAULT_OUTPUT_DIR, help="Output directory")
    parser.add_argument("--min-zipf", type=float, default=DEFAULT_MIN_ZIPF, help="Minimum Zipf threshold (default: 2.0)")
    parser.add_argument("--difficulty-cuts", type=str, default="3.8,2.8", help="Difficulty thresholds (default: 3.8,2.8)")
    parser.add_argument("--sample", type=int, default=0, help="Show N sample records from output")
    parser.add_argument("--rejected-sample", type=int, default=0, help="Show N random rejected records")
    parser.add_argument("--word", type=str, help="Inspect the disposition of a single word (accepted / rejected)")
    args = parser.parse_args()

    cuts = tuple(float(x.strip()) for x in args.difficulty_cuts.split(","))
    refiner = WnRefiner(
        raw_dir=args.raw_dir,
        output_dir=args.output_dir,
        min_zipf=args.min_zipf,
        difficulty_cuts=cuts,
    )

    if args.word:
        inspect_word(args.word, refiner, args.raw_dir)
        return

    if args.letter:
        target_char = args.letter.strip().lower()
        refined = refiner.process_letter(target_char)
        refiner.generate_report({target_char: refined}, target_letter=target_char)

        if args.sample > 0:
            print_samples(refined, args.sample)
        if args.rejected_sample > 0:
            print_rejected_samples(refiner.rejected_records, args.rejected_sample)
        return

    all_refined = refiner.process_all()
    refiner.generate_report(all_refined)


if __name__ == "__main__":
    main()
