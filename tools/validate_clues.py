"""
Programmatic validator for generated clues.

Because clues are produced by an LLM, rule compliance CANNOT be assumed.
This tool validates every row against its source dictionary pool and catches
structural defects that manual inspection may miss.

Usage:
    python tools/validate_clues.py data/clues/a.jsonl --letter a
    python tools/validate_clues.py data/clues/a.jsonl --letter a --show error
    python tools/validate_clues.py data/en/clues/h.jsonl --locale en --letter h

ERROR = blocks release. WARNING = review and decide.
"""

import argparse
import json
import os
import re
import sys
import unicodedata
from collections import Counter
from typing import Dict, List, Optional, Tuple

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)

LOCALE_CONFIG = {
    "tr": {
        "clean_dir": os.path.join(PROJECT_ROOT, "data", "tdk_temiz"),
        "in_scope_letters": set("abcçdefghiklmnoöprsştuüvyz"),
        "source_id_field": "source_entry_id",
        "pool_id_field": "madde_id",
        "pool_word_field": "madde",
        "min_target_words": 5,
        "max_target_words": 9,
        "max_words": 12,
        "filler_patterns": [
            r"için kullanılan", r"verilen ad", r"verilen isim", r"olarak bilinen",
            r"\byarayan\b", r"Hem\b.+\bhem de\b", r"olarak adlandırılan",
            r"olarak tanımlanan", r"anlamına gelen",
        ],
    },
    "en": {
        "clean_dir": os.path.join(PROJECT_ROOT, "data", "en", "wn_clean"),
        "in_scope_letters": set("abcdefghijklmnopqrstuvwyz"),
        "source_id_field": "source_entry_id",
        "pool_id_field": "entry_id",
        "pool_word_field": "lemma",
        "min_target_words": 4,
        "max_target_words": 9,
        "max_words": 12,
        "filler_patterns": [
            r"used for\s+\w+ing",
            r"used to\s+\w+",
            r"a term for",
            r"known as",
            r"\brefers?\s+to\b",
            r"the act of",
            r"a person or thing that",
            r"something that is",
            r"relating to",
            r"Both\b.+\band\b",
        ],
    },
}

IRREGULAR_PLURALS_EN = {
    "children": "child", "men": "man", "women": "woman",
    "feet": "foot", "teeth": "tooth", "geese": "goose",
    "mice": "mouse", "people": "person", "oxen": "ox",
}

_wn_morphy_callable = None
_wn_morphy_checked = False


def get_wn_morphy():
    global _wn_morphy_callable, _wn_morphy_checked
    if not _wn_morphy_checked:
        _wn_morphy_checked = True
        try:
            from wn.morphy import morphy
            _wn_morphy_callable = morphy
        except ImportError:
            print("[!] 'wn' package not found; skipping morphy stem check.", file=sys.stderr)
            _wn_morphy_callable = None
    return _wn_morphy_callable


def to_lower(text: str, locale: str = "tr") -> str:
    if not text:
        return ""
    if locale == "tr":
        return text.translate(str.maketrans({"I": "ı", "İ": "i"})).lower()
    return text.lower()


def fold(text: str, locale: str = "tr") -> str:
    """Normalize text for comparison: lowercase + strip diacritics."""
    decomposed = unicodedata.normalize("NFD", to_lower(text, locale))
    return unicodedata.normalize("NFC", "".join(c for c in decomposed if unicodedata.category(c) != "Mn"))


def _common_prefix(a: str, b: str) -> int:
    n = 0
    for x, y in zip(a, b):
        if x != y:
            break
        n += 1
    return n


def stem_leaks_answer(
    answer: str,
    text: str,
    locale: str = "tr",
    related_forms: Optional[List[str]] = None,
) -> Optional[str]:
    """Return the offending token if the clue text leaks the answer's stem."""
    folded_answer = fold(answer, locale)
    folded_text = fold(text, locale)
    words = re.findall(r"\w+", folded_text)

    if locale == "tr":
        for word in words:
            prefix_len = _common_prefix(folded_answer, word)
            if prefix_len >= 4 or (prefix_len >= 3 and prefix_len >= 0.6 * min(len(folded_answer), len(word))):
                return word
        return None

    # English checks
    # 1. Common prefix >= 4 characters
    for word in words:
        if _common_prefix(folded_answer, word) >= 4:
            return word

    # 2. related_forms match
    if related_forms:
        for rf in related_forms:
            rf_folded = fold(rf, "en")
            if " " in rf_folded:
                if rf_folded in folded_text:
                    return rf
            else:
                if rf_folded in words:
                    return rf

    # 3. morphy base-form match
    morphy = get_wn_morphy()
    if morphy:
        for word in words:
            res = morphy(word)
            for pos_set in res.values():
                if folded_answer in pos_set:
                    return word

    # 4. Irregular plurals fallback
    for word in words:
        if IRREGULAR_PLURALS_EN.get(word) == folded_answer:
            return word

    return None


def load_dictionary(letter: str, config: dict) -> Dict[int, dict]:
    path = os.path.join(config["clean_dir"], f"{letter}.jsonl")
    if not os.path.exists(path):
        sys.exit(f"Source pool not found: {path}\nRun the refiner tool first.")
    records = {}
    id_field = config["pool_id_field"]
    with open(path, encoding="utf-8") as f:
        for line in f:
            if line.strip():
                rec = json.loads(line)
                records[rec[id_field]] = rec
    return records


def validate_row(
    obj: dict,
    dictionary: Dict[int, dict],
    letter: str,
    locale: str = "tr",
) -> Tuple[List[str], List[str]]:
    """Validate a single clue row and return (errors, warnings)."""
    errors, warnings = [], []
    cfg = LOCALE_CONFIG[locale]
    src_id_field = cfg["source_id_field"]
    pool_word_field = cfg["pool_word_field"]

    if obj.get("skip"):
        if not obj.get(src_id_field):
            errors.append(f"skip row missing {src_id_field}")
        if not obj.get("reason"):
            warnings.append("skip row missing reason")
        return errors, warnings

    for field in ("letter", "clue", "accepted", "difficulty", src_id_field):
        if field not in obj:
            errors.append(f"missing field: {field}")
    if errors:
        return errors, warnings

    clue, accepted = obj["clue"], obj["accepted"]

    if obj["letter"] != letter:
        errors.append(f"letter '{obj['letter']}', expected '{letter}'")
    if obj["letter"] not in cfg["in_scope_letters"]:
        errors.append(f"out-of-scope letter: {obj['letter']}")
    if not isinstance(obj["difficulty"], int) or not 1 <= obj["difficulty"] <= 3:
        errors.append(f"invalid difficulty: {obj['difficulty']}")

    if not isinstance(accepted, list) or not accepted:
        errors.append("accepted is empty or not a list")
        return errors, warnings

    answer = accepted[0]
    if to_lower(answer, locale)[0] != letter:
        errors.append(f"canonical answer '{answer}' does not start with '{letter}'")

    # Source dictionary lookup
    src_id = obj[src_id_field]
    source_entry = dictionary.get(src_id)
    if source_entry is None:
        errors.append(f"{src_id_field} {src_id} not found in pool")
    elif to_lower(source_entry[pool_word_field], locale) != to_lower(answer, locale):
        errors.append(f"answer '{answer}' != source entry '{source_entry[pool_word_field]}' (id {src_id})")

    # Stem leakage check
    rel_forms = source_entry.get("related_forms") if source_entry else None
    leaked = stem_leaks_answer(answer, clue, locale=locale, related_forms=rel_forms)
    if leaked:
        errors.append(f"clue leaks answer stem: '{leaked}'")

    # Alternative answer checks
    canonical_char = to_lower(answer, locale)[0]
    for alt in accepted[1:]:
        alt_low = to_lower(alt, locale)
        if not alt_low or alt_low[0] != canonical_char:
            warnings.append(f"alternative starts with different letter ({alt}) — clue may be too loose")

        if locale == "tr":
            fa, fc = fold(alt, "tr").replace(" ", ""), fold(answer, "tr").replace(" ", "")
            if fa == fc:
                warnings.append(f"redundant alternative already matched by normalization ({alt})")
            elif fa in (fc + "ler", fc + "lar", fc + "leri", fc + "lari"):
                warnings.append(f"plural suffix alternative should not be listed ({alt})")
            elif any(
                (fc.endswith(u) and fa == fc[: -len(u)] + k)
                or (fa.endswith(u) and fc == fa[: -len(u)] + k)
                for u, k in (("mak", "ma"), ("mek", "me"))
            ):
                warnings.append(f"mechanical verbal-noun alternative should not be listed ({alt})")
        else:
            fa = fold(alt, "en")
            fc = fold(answer, "en")
            norm_a = re.sub(r"[^a-z0-9]", "", fa)
            norm_c = re.sub(r"[^a-z0-9]", "", fc)
            if norm_a == norm_c:
                warnings.append(f"redundant alternative already matched by normalization ({alt})")
                continue

            # Plural check
            is_plural = False
            if fa.endswith("s") and fa[:-1] == fc:
                is_plural = True
            elif fa.endswith("es") and (fa[:-2] == fc or (fc.endswith("e") and fa[:-1] == fc)):
                is_plural = True
            elif fa.endswith("ies") and fc.endswith("y") and fa[:-3] == fc[:-1]:
                is_plural = True
            elif IRREGULAR_PLURALS_EN.get(fa) == fc or (
                fc in IRREGULAR_PLURALS_EN.values()
                and any(k == fa for k, v in IRREGULAR_PLURALS_EN.items() if v == fc)
            ):
                is_plural = True

            if is_plural:
                warnings.append(f"plural suffix alternative should not be listed ({alt})")
                continue

            # Verb inflection check
            is_verb_form = False
            if fa.endswith("ing") and (
                fa[:-3] == fc
                or fa[:-3] == fc.rstrip("e")
                or (len(fa) > 4 and fa[-4] == fa[-5] and fa[:-4] == fc)
            ):
                is_verb_form = True
            elif fa.endswith("ed") and (
                fa[:-2] == fc
                or fa[:-1] == fc
                or (len(fa) > 3 and fa[-3] == fa[-4] and fa[:-3] == fc)
            ):
                is_verb_form = True

            if is_verb_form:
                warnings.append(f"verb inflection alternative should not be listed ({alt})")
                continue

            # -er agent noun check
            is_er_agent = False
            if fa.endswith("er") and (
                fa[:-2] == fc
                or fa[:-1] == fc
                or (len(fa) > 3 and fa[-3] == fa[-4] and fa[:-3] == fc)
            ):
                is_er_agent = True

            if is_er_agent:
                warnings.append(f"-er agent noun alternative should not be listed ({alt})")
                continue

    word_count = len(clue.split())
    max_w = cfg["max_words"]
    if word_count > max_w:
        warnings.append(f"clue exceeds word limit ({word_count} words, max {max_w})")
    if clue.rstrip().endswith("."):
        warnings.append("clue ends with a period (clues should not have a trailing period)")

    for pattern in cfg["filler_patterns"]:
        match = re.search(pattern, clue, re.IGNORECASE)
        if match:
            warnings.append(f"filler pattern: '{match.group()}'")
            break

    if obj.get("style") not in ("plain", "playful", None):
        warnings.append(f"unrecognized style value: {obj['style']}")

    return errors, warnings


def main():
    parser = argparse.ArgumentParser(description="Validate generated clues against the source dictionary pool.")
    parser.add_argument("file", help="Path to clue JSONL file")
    parser.add_argument("--letter", required=True, help="Expected letter (e.g., ç, h)")
    parser.add_argument("--locale", choices=["tr", "en"], default="tr", help="Locale setting (default: tr)")
    parser.add_argument("--show", choices=["error", "warning", "all"], help="Print individual findings")
    parser.add_argument("--clean-out", help="Write only error-free non-skip rows to this file")
    args = parser.parse_args()

    locale = args.locale
    cfg = LOCALE_CONFIG[locale]
    letter = to_lower(args.letter, locale)[0]
    dictionary = load_dictionary(letter, cfg)

    rows, malformed_json = [], 0
    with open(args.file, encoding="utf-8") as f:
        for line_no, raw_line in enumerate(f, 1):
            if not raw_line.strip():
                continue
            try:
                rows.append((line_no, json.loads(raw_line)))
            except json.JSONDecodeError as e:
                malformed_json += 1
                print(f"  line {line_no}: malformed JSON — {e}")

    failed, warned, clean = [], [], []
    error_types, warning_types = Counter(), Counter()

    for line_no, obj in rows:
        errs, warns = validate_row(obj, dictionary, letter, locale=locale)
        for e in errs:
            error_types[e.split(":")[0].split("—")[0].strip()] += 1
        for w in warns:
            warning_types[w.split(":")[0].split("(")[0].strip()] += 1
        if errs:
            failed.append((line_no, obj, errs, warns))
        else:
            clean.append(obj)
            if warns:
                warned.append((line_no, obj, warns))

    clue_texts = Counter()
    lengths = []
    styles = Counter()
    for _, obj in rows:
        if not obj.get("skip") and obj.get("clue"):
            clue_texts[to_lower(obj["clue"].strip(), locale)] += 1
            lengths.append(len(obj["clue"].split()))
            styles[obj.get("style", "unspecified")] += 1
    duplicate_clues = {k: v for k, v in clue_texts.items() if v > 1}

    skip_count = sum(1 for _, obj in rows if obj.get("skip"))
    generated_count = len(rows) - skip_count

    min_t = cfg["min_target_words"]
    max_t = cfg["max_target_words"]
    max_w = cfg["max_words"]

    print("=" * 70)
    print(f"AUDIT — {args.file} (locale: {locale})")
    print("=" * 70)
    print(f"  Total rows           : {len(rows)}  (malformed JSON: {malformed_json})")
    print(f"  Generated clues      : {generated_count}")
    print(f"  Skipped              : {skip_count}")
    print(f"  FAILED (blocking)    : {len(failed)}")
    print(f"  With warnings        : {len(warned)}")
    print(f"  Clean                : {len(clean) - len(warned)}")

    if error_types:
        print("\n  --- error types ---")
        for k, v in error_types.most_common():
            print(f"    {k:<52}{v:>4}")
    if warning_types:
        print("\n  --- warning types ---")
        for k, v in warning_types.most_common():
            print(f"    {k:<52}{v:>4}")

    if lengths:
        lengths.sort()
        median_len = lengths[len(lengths) // 2]
        in_target = sum(1 for length in lengths if min_t <= length <= max_t)
        print("\n  --- length ---")
        print(f"    median {median_len} words  (target {min_t}-{max_t})")
        print(f"    within target: {in_target}/{len(lengths)}  ({in_target / len(lengths) * 100:.0f}%)")
        print(f"    over {max_w} words: {sum(1 for length in lengths if length > max_w)}")

    if styles:
        playful = styles.get("playful", 0)
        total_styles = sum(styles.values())
        print("\n  --- style distribution ---")
        print(f"    playful: {playful}/{total_styles} ({playful / total_styles * 100:.0f}%) — target ~15%")
        if styles.get("unspecified"):
            print(f"    missing style field: {styles['unspecified']}")
        if playful / total_styles > 0.25:
            print("    [!] Playful ratio is high — plain should be the default")

    if duplicate_clues:
        print(f"\n  [!] Duplicate clue texts: {len(duplicate_clues)}")

    if args.show in ("error", "all"):
        print("\n" + "=" * 70)
        print("FAILED ROWS")
        print("=" * 70)
        for line_no, obj, errs, warns in failed:
            print(f"\n  line {line_no}: {obj.get('accepted', ['?'])[0]}")
            print(f"    clue   : {obj.get('clue', '')[:95]}")
            for e in errs:
                print(f"    ERROR  : {e}")
            if args.show == "all":
                for w in warns:
                    print(f"    warning: {w}")

    if args.show in ("warning", "all"):
        print("\n" + "=" * 70)
        print("WARNING ROWS")
        print("=" * 70)
        for line_no, obj, warns in warned:
            print(f"\n  line {line_no}: {obj['accepted'][0]}")
            print(f"    clue   : {obj['clue'][:95]}")
            for w in warns:
                print(f"    warning: {w}")
        if args.show == "warning":
            for line_no, obj, errs, warns in failed:
                if warns:
                    print(f"\n  line {line_no}: {obj.get('accepted', ['?'])[0]} (warning on failed row)")
                    print(f"    clue   : {obj.get('clue', '')[:95]}")
                    for w in warns:
                        print(f"    warning: {w}")

    if args.clean_out:
        clean_rows = [obj for obj in clean if not obj.get("skip")]
        with open(args.clean_out, "w", encoding="utf-8") as f:
            for obj in clean_rows:
                f.write(json.dumps(obj, ensure_ascii=False) + "\n")
        print(f"\n[+] Wrote {len(clean_rows)} error-free rows to '{args.clean_out}'.")

    sys.exit(1 if failed or malformed_json else 0)


if __name__ == "__main__":
    main()
