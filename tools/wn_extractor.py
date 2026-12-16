"""
Open English WordNet Extractor
Produces raw per-letter dictionary dumps for the English edition of Rolla.

Features:
1. Extracts Open English WordNet (oewn:2024) entries into per-letter raw JSONL files.
2. Maintains deterministic integer entry_id mapping (data/en/_entry_ids.json, starting at 100000).
3. Covers 25 letters (excluding x, which is written to _out_of_scope.jsonl).
4. Extracts gloss, examples, lexname, domains, hypernyms, and instance_of per sense.
5. Builds related_forms from derivational relations, morphy inflections, and regular suffixes (-s, -es, -ing, -ed, -er).
6. Attaches zipf frequency scores via wordfreq.
7. Produces _report.json and a terminal summary.
"""

import argparse
import json
import os
import re
import statistics
import sys
from collections import Counter, defaultdict
from typing import Dict, List, Optional, Set, Tuple

# Ensure UTF-8 output support on Windows consoles
if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

import wn
import wordfreq
from wn._db import connect

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
DATA_DIR = os.path.join(PROJECT_ROOT, "data")
EN_DATA_DIR = os.path.join(DATA_DIR, "en")
DEFAULT_OUTPUT_DIR = os.path.join(EN_DATA_DIR, "wn_raw")
DEFAULT_ENTRY_IDS_FILE = os.path.join(EN_DATA_DIR, "_entry_ids.json")
REPORT_FILE = "_report.json"
OUT_OF_SCOPE_FILE = "_out_of_scope.jsonl"

# 25-letter game alphabet (x is out of scope)
EN_ALPHABET = [c for c in "abcdefghijklmnopqrstuvwxyz" if c != "x"]
IN_SCOPE_SET = set(EN_ALPHABET)
STARTING_ENTRY_ID = 100000


def get_regular_forms(lemma: str) -> List[str]:
    """
    Generate regular inflected/derived forms (-s, -es, -ing, -ed, -er) for an English lemma.
    For multiword lemmas, suffixes are attached to the final word.
    """
    parts = re.split(r"(\s+|_)", lemma)
    if len(parts) > 1:
        base = "".join(parts[:-1])
        last = parts[-1]
    else:
        base = ""
        last = lemma

    low = last.lower()
    if not low:
        return []

    # 1. -s / -es
    if low.endswith(("s", "sh", "ch", "x", "z")):
        s_form = last + "es"
    elif len(low) > 1 and low.endswith("y") and low[-2] not in "aeiou":
        s_form = last[:-1] + "ies"
    else:
        s_form = last + "s"

    # 2. -ed
    if low.endswith("e"):
        ed_form = last + "d"
    elif len(low) > 1 and low.endswith("y") and low[-2] not in "aeiou":
        ed_form = last[:-1] + "ied"
    else:
        ed_form = last + "ed"

    # 3. -ing
    if low.endswith("ie"):
        ing_form = last[:-2] + "ying"
    elif low.endswith("e") and not low.endswith(("ee", "oe", "ye")):
        ing_form = last[:-1] + "ing"
    else:
        ing_form = last + "ing"

    # 4. -er
    if low.endswith("e"):
        er_form = last + "r"
    elif len(low) > 1 and low.endswith("y") and low[-2] not in "aeiou":
        er_form = last[:-1] + "ier"
    else:
        er_form = last + "er"

    forms = [s_form, ed_form, ing_form, er_form]
    return [base + f for f in forms]


def compute_zipf(lemma: str, multiword: bool) -> float:
    """Compute Zipf frequency score (0-8) via wordfreq."""
    if multiword:
        words = [w for w in re.split(r"[\s_]+", lemma.strip()) if w]
        if words:
            z = min(wordfreq.zipf_frequency(w, "en") for w in words)
        else:
            z = 0.0
    else:
        z = wordfreq.zipf_frequency(lemma, "en")
    return round(float(z), 2)


class EntryIdManager:
    """Persistent deterministic mapping from WordNet IDs to integer entry IDs."""

    def __init__(self, path: str = DEFAULT_ENTRY_IDS_FILE):
        self.path = path
        self.mapping: Dict[str, int] = {}
        self.next_id = STARTING_ENTRY_ID
        self.loaded = False
        self.load()

    def load(self):
        if os.path.exists(self.path):
            try:
                with open(self.path, "r", encoding="utf-8") as f:
                    self.mapping = json.load(f)
                if self.mapping:
                    self.next_id = max(self.mapping.values()) + 1
            except Exception as e:
                print(f"[!] Failed to read entry_ids file, starting fresh: {e}")
                self.mapping = {}
                self.next_id = STARTING_ENTRY_ID
        self.loaded = True

    def get_or_assign(self, wn_id: str) -> int:
        if wn_id not in self.mapping:
            self.mapping[wn_id] = self.next_id
            self.next_id += 1
        return self.mapping[wn_id]

    def save(self):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        tmp_path = self.path + ".tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(self.mapping, f, indent=2)
        os.replace(tmp_path, self.path)


class WnExtractor:
    """Extracts raw word records from Open English WordNet."""

    def __init__(
        self,
        output_dir: str = DEFAULT_OUTPUT_DIR,
        entry_ids_file: str = DEFAULT_ENTRY_IDS_FILE,
        lexicon: str = "oewn:2024",
    ):
        self.output_dir = output_dir
        self.id_mgr = EntryIdManager(entry_ids_file)
        self.lexicon = lexicon
        self.ew = wn.Wordnet(lexicon)

    def extract_word_record(self, w: wn.Word) -> Dict:
        lemma = w.lemma()
        wn_id = w.id
        entry_id = self.id_mgr.get_or_assign(wn_id)
        pos = w.pos
        multiword = bool(" " in lemma or "_" in lemma)
        capitalized = bool(lemma and lemma[0].isupper())

        # Senses
        senses = []
        for rank, s in enumerate(w.senses(), 1):
            syn = s.synset()
            gloss = syn.definition() or ""

            # Examples
            examples = []
            for ex in syn.examples():
                if ex and str(ex) not in examples:
                    examples.append(str(ex))
            for ex in s.examples():
                if ex and str(ex) not in examples:
                    examples.append(str(ex))

            lexname = syn.lexfile() or ""

            # Domains
            domains_set: Set[str] = set()
            for rel in ("domain_topic", "domain_region", "exemplifies"):
                for target in syn.relations().get(rel, []):
                    if hasattr(target, "lemmas"):
                        domains_set.update(target.lemmas())
                for target in s.relations().get(rel, []):
                    if hasattr(target, "lemmas"):
                        domains_set.update(target.lemmas())
                    elif hasattr(target, "word"):
                        domains_set.add(target.word().lemma())

            # Hypernyms
            hypernyms: List[str] = []
            for h in syn.hypernyms():
                for h_lemma in h.lemmas():
                    if h_lemma not in hypernyms:
                        hypernyms.append(h_lemma)

            # Instance of
            inst_targets = syn.relations().get("instance_hypernym", [])
            instance_of = None
            if inst_targets and hasattr(inst_targets[0], "lemmas") and inst_targets[0].lemmas():
                instance_of = inst_targets[0].lemmas()[0]

            senses.append({
                "rank": rank,
                "synset_id": syn.id,
                "gloss": gloss,
                "examples": examples,
                "lexname": lexname,
                "domains": sorted(list(domains_set)),
                "hypernyms": hypernyms,
                "instance_of": instance_of,
            })

        # Related forms
        related: Set[str] = set()
        for dw in w.derived_words():
            related.add(dw.lemma())
            for form in dw.forms():
                related.add(form)

        for s in w.senses():
            for rel, targets in s.relations().items():
                if "derivation" in rel.lower():
                    for target in targets:
                        if hasattr(target, "word"):
                            tw = target.word()
                            related.add(tw.lemma())
                            for form in tw.forms():
                                related.add(form)
                        elif hasattr(target, "lemmas"):
                            related.update(target.lemmas())

        for form in w.forms():
            related.add(form)

        for rf in get_regular_forms(lemma):
            related.add(rf)

        related.discard(lemma)
        related_forms = sorted(list(related))

        zipf = compute_zipf(lemma, multiword)

        return {
            "lemma": lemma,
            "entry_id": entry_id,
            "wn_id": wn_id,
            "pos": pos,
            "multiword": multiword,
            "capitalized": capitalized,
            "senses": senses,
            "related_forms": related_forms,
            "zipf": zipf,
        }

    def get_entries_for_letter(self, letter: str) -> List[Tuple[str, str, str]]:
        """Query SQLite directly for (e.id, form, pos) entries starting with the given letter."""
        conn = connect()
        cur = conn.cursor()
        char_low = letter.lower()
        char_up = letter.upper()
        cur.execute(
            """
            SELECT DISTINCT e.id, f.form, e.pos
            FROM entries e
            JOIN forms f ON e.rowid = f.entry_rowid
            WHERE f.rank = 0 AND (f.form LIKE ? OR f.form LIKE ?)
            ORDER BY f.form
            """,
            (f"{char_low}%", f"{char_up}%"),
        )
        return cur.fetchall()

    def get_all_entries(self) -> List[Tuple[str, str, str]]:
        """Return all lemma rows from the WordNet SQLite database."""
        conn = connect()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT DISTINCT e.id, f.form, e.pos
            FROM entries e
            JOIN forms f ON e.rowid = f.entry_rowid
            WHERE f.rank = 0
            ORDER BY f.form
            """
        )
        return cur.fetchall()

    def process_letter(self, letter: str) -> List[Dict]:
        target_char = letter.lower()
        is_in_scope = target_char in IN_SCOPE_SET
        rows = self.get_entries_for_letter(target_char)
        print(f"[*] Extracting {len(rows)} WordNet entries for letter '{target_char}'...")

        records = []
        for eid, form, _pos in rows:
            first_c = form[0].lower() if form else ""
            if first_c != target_char:
                continue
            w = self.ew.word(eid)
            rec = self.extract_word_record(w)
            records.append(rec)

        records.sort(key=lambda r: r["entry_id"])

        os.makedirs(self.output_dir, exist_ok=True)
        if is_in_scope:
            out_file = os.path.join(self.output_dir, f"{target_char}.jsonl")
        else:
            out_file = os.path.join(self.output_dir, OUT_OF_SCOPE_FILE)

        mode = "a" if not is_in_scope and os.path.exists(out_file) else "w"
        with open(out_file, mode, encoding="utf-8") as f:
            for rec in records:
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")

        self.id_mgr.save()
        print(f"[+] Completed '{target_char}': {len(records)} records -> {out_file}")
        return records

    def process_all(self) -> Dict[str, List[Dict]]:
        rows = self.get_all_entries()
        print(f"[*] Processing {len(rows)} total WordNet lemma entries...")

        partitioned: Dict[str, List[Dict]] = defaultdict(list)
        out_of_scope_records: List[Dict] = []

        total = len(rows)
        for idx, (eid, _form, _pos) in enumerate(rows, 1):
            if idx % 10000 == 0 or idx == total:
                print(f"    Processing: {idx}/{total} ({idx / total * 100:.1f}%)")
            w = self.ew.word(eid)
            rec = self.extract_word_record(w)
            first_c = rec["lemma"][0].lower() if rec["lemma"] else ""
            if first_c in IN_SCOPE_SET:
                partitioned[first_c].append(rec)
            else:
                out_of_scope_records.append(rec)

        os.makedirs(self.output_dir, exist_ok=True)
        for char in EN_ALPHABET:
            recs = partitioned.get(char, [])
            recs.sort(key=lambda r: r["entry_id"])
            out_file = os.path.join(self.output_dir, f"{char}.jsonl")
            with open(out_file, "w", encoding="utf-8") as f:
                for rec in recs:
                    f.write(json.dumps(rec, ensure_ascii=False) + "\n")

        out_of_scope_records.sort(key=lambda r: r["entry_id"])
        oos_file = os.path.join(self.output_dir, OUT_OF_SCOPE_FILE)
        with open(oos_file, "w", encoding="utf-8") as f:
            for rec in out_of_scope_records:
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")

        self.id_mgr.save()
        print("[+] All letters and out-of-scope records written.")
        return partitioned

    def generate_report(self, records: List[Dict], letter: Optional[str] = None) -> Dict:
        total = len(records)
        if total == 0:
            return {}

        per_letter = Counter()
        for r in records:
            c = r["lemma"][0].lower() if r["lemma"] else ""
            per_letter[c] += 1

        pos_dist = Counter(r["pos"] for r in records)
        multiword_count = sum(1 for r in records if r["multiword"])
        capitalized_count = sum(1 for r in records if r["capitalized"])
        empty_related_count = sum(1 for r in records if not r["related_forms"])
        zipfs = [r["zipf"] for r in records]
        zipf_med = statistics.median(zipfs) if zipfs else 0.0

        report = {
            "total_lemma": total,
            "processed_letter": letter,
            "per_letter_counts": dict(per_letter),
            "pos_distribution": dict(pos_dist),
            "multiword_ratio": round(multiword_count / total, 4),
            "capitalized_ratio": round(capitalized_count / total, 4),
            "zipf_median": round(zipf_med, 2),
            "empty_related_forms_ratio": round(empty_related_count / total, 4),
        }

        os.makedirs(self.output_dir, exist_ok=True)
        report_path = os.path.join(self.output_dir, REPORT_FILE)
        with open(report_path, "w", encoding="utf-8") as f:
            json.dump(report, f, indent=2, ensure_ascii=False)

        print("\n" + "=" * 65)
        print("WORDNET RAW EXTRACTOR — EXTRACTION REPORT")
        print("=" * 65)
        print(f"Total lemmas processed    : {total}")
        if letter:
            print(f"Processed letter          : {letter.upper()} / {letter}")
        print(f"Multiword ratio           : {report['multiword_ratio'] * 100:.2f}%")
        print(f"Capitalized ratio         : {report['capitalized_ratio'] * 100:.2f}%")
        print(f"Median Zipf               : {report['zipf_median']}")
        print(f"Empty related_forms ratio : {report['empty_related_forms_ratio'] * 100:.2f}%")
        print("-" * 65)
        print("POS DISTRIBUTION:")
        for pos, count in pos_dist.most_common():
            print(f"  {pos:<5}: {count:>6} ({count / total * 100:.1f}%)")
        print("=" * 65)
        print(f"[+] Report saved: {report_path}\n")

        return report

    def print_alphabet_stats(self):
        """Print per-letter lemma counts and the 5 shallowest letters from the WordNet DB."""
        conn = connect()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT lower(substr(f.form, 1, 1)) as first_char, count(DISTINCT e.id)
            FROM entries e
            JOIN forms f ON e.rowid = f.entry_rowid
            WHERE f.rank = 0
            GROUP BY first_char
            """
        )
        counts = dict(cur.fetchall())
        in_scope_counts = {c: counts.get(c, 0) for c in EN_ALPHABET}
        total_in_scope = sum(in_scope_counts.values())

        print("\n" + "=" * 62)
        print("WORDNET LEMMA DISTRIBUTION BY LETTER (25 Letters)")
        print("=" * 62)
        print(f"{'LETTER':^6} | {'STATUS':^14} | {'LEMMA COUNT':^16} | {'SHARE (%)':^12}")
        print("-" * 62)

        for char in "abcdefghijklmnopqrstuvwxyz":
            count = counts.get(char, 0)
            if char == "x":
                status = "OUT OF SCOPE"
                pct = "-"
            else:
                status = "IN SCOPE"
                pct = f"{(count / total_in_scope * 100):.2f}%" if total_in_scope > 0 else "0.00%"
            label = f"{char.upper()}/{char}"
            print(f"{label:^6} | {status:^14} | {count:^16} | {pct:^12}")

        print("=" * 62)
        print(f"Total in-scope lemmas: {total_in_scope}")
        print(f"Out-of-scope letter: X/x ({counts.get('x', 0)} lemmas)")

        shallowest_5 = sorted(in_scope_counts.items(), key=lambda x: x[1])[:5]
        print("\n" + "#" * 45)
        print("SHALLOWEST 5 LETTERS (RISK GROUP)")
        print("#" * 45)
        for rank, (char, count) in enumerate(shallowest_5, 1):
            print(f"{rank}. Letter '{char.upper()}/{char}': {count} lemmas")
        print("#" * 45 + "\n")


def main():
    parser = argparse.ArgumentParser(description="Open English WordNet Raw Extractor")
    parser.add_argument("--letter", type=str, help="Process only the specified letter (e.g., h)")
    parser.add_argument("--sample", type=int, default=0, help="Print N sample records from output")
    parser.add_argument("--word", type=str, help="Display full extracted record(s) for a specific word")
    parser.add_argument("--stats", action="store_true", help="Show letter distribution table and shallowest letters")
    parser.add_argument("--out", type=str, default=DEFAULT_OUTPUT_DIR, help="Output directory")
    parser.add_argument("--entry-ids", type=str, default=DEFAULT_ENTRY_IDS_FILE, help="Path to entry_ids JSON file")
    args = parser.parse_args()

    extractor = WnExtractor(output_dir=args.out, entry_ids_file=args.entry_ids)

    if args.stats:
        extractor.print_alphabet_stats()
        return

    if args.word:
        target_word = args.word.strip()
        matching_words = extractor.ew.words(target_word)
        if not matching_words:
            print(f"[!] No WordNet record found for '{target_word}'.")
            return
        print(f"[*] Found {len(matching_words)} records for '{target_word}':\n")
        for w in matching_words:
            rec = extractor.extract_word_record(w)
            print(json.dumps(rec, ensure_ascii=False, indent=2))
        return

    if args.letter:
        records = extractor.process_letter(args.letter)
        extractor.generate_report(records, letter=args.letter)

        if args.sample > 0 and records:
            print(f"\n--- {args.sample} SAMPLE RECORDS FOR '{args.letter}' ---")
            step = max(1, len(records) // args.sample)
            samples = [records[i * step] for i in range(min(args.sample, len(records)))]
            for i, s in enumerate(samples, 1):
                print(f"\n[Sample {i}] {s['lemma']} ({s['pos']}, entry_id={s['entry_id']}):")
                print(json.dumps(s, ensure_ascii=False, indent=2))
        return

    partitioned = extractor.process_all()
    all_records = [r for recs in partitioned.values() for r in recs]
    extractor.generate_report(all_records)


if __name__ == "__main__":
    main()
