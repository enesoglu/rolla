"""
Üretilen ipuçlarının programatik denetimi.

Üretim aşaması bir LLM olduğu için çıktının kurallara uyduğu VARSAYILAMAZ.
Bu araç her satırı kaynak sözlüğe karşı doğrular ve insan gözünün
yakalayamayacağı yapısal hataları bulur.

Kullanım:
    python tools/validate_clues.py data/clues/a.jsonl --harf a
    python tools/validate_clues.py data/clues/a.jsonl --harf a --goster hata
    python tools/validate_clues.py data/en/clues/h.jsonl --locale en --letter h

HATA = yayına giremez. UYARI = gözden geçir, karar senin.
"""

import argparse
import json
import os
import re
import sys
import unicodedata
from collections import Counter, defaultdict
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
        "source_id_field": "source_madde_id",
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
    "mice": "mouse", "people": "person", "oxen": "ox"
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
            print("[!] 'wn' paketi bulunamadı, morphy kök kontrolü atlanıyor.", file=sys.stderr)
            _wn_morphy_callable = None
    return _wn_morphy_callable


def to_lower(text: str, locale: str = "tr") -> str:
    if not text:
        return ""
    if locale == "tr":
        return text.translate(str.maketrans({"I": "ı", "İ": "i"})).lower()
    return text.lower()


def fold(text: str, locale: str = "tr") -> str:
    """Karşılaştırma için: küçük harf + aksan sadeleştirme."""
    d = unicodedata.normalize("NFD", to_lower(text, locale))
    return unicodedata.normalize("NFC", "".join(c for c in d if unicodedata.category(c) != "Mn"))


def _ortak_onek(a: str, b: str) -> int:
    n = 0
    for x, y in zip(a, b):
        if x != y:
            break
        n += 1
    return n


def kok_siziyor_mu(cevap: str, metin: str, locale: str = "tr", related_forms: Optional[List[str]] = None) -> Optional[str]:
    """Metinde cevabın kökünü ele veren kelime varsa onu döner."""
    c = fold(cevap, locale)
    folded_metin = fold(metin, locale)
    words = re.findall(r"\w+", folded_metin)

    if locale == "tr":
        for kelime in words:
            lcp = _ortak_onek(c, kelime)
            if lcp >= 4 or (lcp >= 3 and lcp >= 0.6 * min(len(c), len(kelime))):
                return kelime
        return None

    # İngilizce dalı
    # 1. Ortak önek >= 4 karakter
    for kelime in words:
        if _ortak_onek(c, kelime) >= 4:
            return kelime

    # 2. related_forms kontrolü
    if related_forms:
        for rf in related_forms:
            rf_f = fold(rf, "en")
            if " " in rf_f:
                if rf_f in folded_metin:
                    return rf
            else:
                if rf_f in words:
                    return rf

    # 3. morphy taban biçimi kontrolü
    morphy = get_wn_morphy()
    if morphy:
        for kelime in words:
            res = morphy(kelime)
            for pos_set in res.values():
                if c in pos_set:
                    return kelime

    # Irregular plurals fallback
    for kelime in words:
        if IRREGULAR_PLURALS_EN.get(kelime) == c:
            return kelime

    return None


def sozlugu_yukle(harf: str, config: dict) -> Dict[int, dict]:
    yol = os.path.join(config["clean_dir"], f"{harf}.jsonl")
    if not os.path.exists(yol):
        sys.exit(f"Kaynak havuz bulunamadı: {yol}\nÖnce arıtma aracını çalıştırın.")
    kayitlar = {}
    id_field = config["pool_id_field"]
    with open(yol, encoding="utf-8") as f:
        for satir in f:
            if satir.strip():
                r = json.loads(satir)
                kayitlar[r[id_field]] = r
    return kayitlar


def satiri_denetle(obj: dict, sozluk: Dict[int, dict], harf: str, locale: str = "tr") -> tuple:
    """(hatalar, uyarilar) döner."""
    hata, uyari = [], []
    cfg = LOCALE_CONFIG[locale]
    src_id_field = cfg["source_id_field"]
    pool_word_field = cfg["pool_word_field"]

    if obj.get("skip"):
        if not obj.get(src_id_field):
            hata.append(f"skip kaydında {src_id_field} yok")
        if not obj.get("reason"):
            uyari.append("skip kaydında gerekçe yok")
        return hata, uyari

    for alan in ("letter", "clue", "accepted", "difficulty", src_id_field):
        if alan not in obj:
            hata.append(f"eksik alan: {alan}")
    if hata:
        return hata, uyari

    clue, kabul = obj["clue"], obj["accepted"]

    if obj["letter"] != harf:
        hata.append(f"letter '{obj['letter']}', beklenen '{harf}'")
    if obj["letter"] not in cfg["in_scope_letters"]:
        hata.append(f"kapsam dışı harf: {obj['letter']}")
    if not isinstance(obj["difficulty"], int) or not 1 <= obj["difficulty"] <= 3:
        hata.append(f"difficulty geçersiz: {obj['difficulty']}")

    if not isinstance(kabul, list) or not kabul:
        hata.append("accepted boş veya liste değil")
        return hata, uyari

    cevap = kabul[0]
    if to_lower(cevap, locale)[0] != harf:
        hata.append(f"kanonik cevap '{cevap}' '{harf}' ile başlamıyor")

    # Kaynak eşleşmesi
    src_id = obj[src_id_field]
    kaynak = sozluk.get(src_id)
    if kaynak is None:
        hata.append(f"{src_id_field} {src_id} havuzda yok")
    elif to_lower(kaynak[pool_word_field], locale) != to_lower(cevap, locale):
        hata.append(f"cevap '{cevap}' ≠ kaynak madde '{kaynak[pool_word_field]}' (id {src_id})")

    # Kök sızıntısı
    rel_forms = kaynak.get("related_forms") if kaynak else None
    sizan = kok_siziyor_mu(cevap, clue, locale=locale, related_forms=rel_forms)
    if sizan:
        hata.append(f"ipucu cevabın kökünü sızdırıyor: '{sizan}'")

    # Alternatif cevap kontrolleri
    canonical_char = to_lower(cevap, locale)[0]
    for alt in kabul[1:]:
        # İlk harf kontrolü (her iki locale için de geçerli)
        alt_low = to_lower(alt, locale)
        if not alt_low or alt_low[0] != canonical_char:
            uyari.append(f"farklı harfle başlayan alternatif ({alt}) — ipucu fazla gevşek olabilir")

        if locale == "tr":
            fa, fc = fold(alt, "tr").replace(" ", ""), fold(cevap, "tr").replace(" ", "")
            if fa == fc:
                uyari.append(f"normalizasyonla zaten eşleşen gereksiz alternatif ({alt})")
            elif fa in (fc + "ler", fc + "lar", fc + "leri", fc + "lari"):
                uyari.append(f"çoğul eki alternatif, eklenmemeli ({alt})")
            elif any(
                (fc.endswith(u) and fa == fc[: -len(u)] + k)
                or (fa.endswith(u) and fc == fa[: -len(u)] + k)
                for u, k in (("mak", "ma"), ("mek", "me"))
            ):
                uyari.append(f"mekanik fiil türevi alternatif, eklenmemeli ({alt})")
        else:
            fa = fold(alt, "en")
            fc = fold(cevap, "en")
            norm_a = re.sub(r"[^a-z0-9]", "", fa)
            norm_c = re.sub(r"[^a-z0-9]", "", fc)
            if norm_a == norm_c:
                uyari.append(f"normalizasyonla zaten eşleşen gereksiz alternatif ({alt})")
                continue

            # Çoğul kontrolü
            is_plural = False
            if fa.endswith("s") and fa[:-1] == fc:
                is_plural = True
            elif fa.endswith("es") and (fa[:-2] == fc or (fc.endswith("e") and fa[:-1] == fc)):
                is_plural = True
            elif fa.endswith("ies") and fc.endswith("y") and fa[:-3] == fc[:-1]:
                is_plural = True
            elif IRREGULAR_PLURALS_EN.get(fa) == fc or (fc in IRREGULAR_PLURALS_EN.values() and any(k == fa for k, v in IRREGULAR_PLURALS_EN.items() if v == fc)):
                is_plural = True

            if is_plural:
                uyari.append(f"çoğul eki alternatif, eklenmemeli ({alt})")
                continue

            # Fiil çekimi kontrolü
            is_verb_form = False
            if fa.endswith("ing") and (fa[:-3] == fc or fa[:-3] == fc.rstrip("e") or (len(fa) > 4 and fa[-4] == fa[-5] and fa[:-4] == fc)):
                is_verb_form = True
            elif fa.endswith("ed") and (fa[:-2] == fc or fa[:-1] == fc or (len(fa) > 3 and fa[-3] == fa[-4] and fa[:-3] == fc)):
                is_verb_form = True

            if is_verb_form:
                uyari.append(f"fiil çekimi alternatif, eklenmemeli ({alt})")
                continue

            # -er fail adı kontrolü
            is_er_agent = False
            if fa.endswith("er") and (fa[:-2] == fc or fa[:-1] == fc or (len(fa) > 3 and fa[-3] == fa[-4] and fa[:-3] == fc)):
                is_er_agent = True

            if is_er_agent:
                uyari.append(f"-er fail adı alternatif, eklenmemeli ({alt})")
                continue

    n = len(clue.split())
    max_w = cfg["max_words"]
    if n > max_w:
        uyari.append(f"ipucu üst sınırdan uzun ({n} kelime, sınır {max_w})")
    if clue.rstrip().endswith("."):
        uyari.append("ipucu nokta ile bitiyor (ipucunda sonda nokta bulunmaz)")

    for kalip in cfg["filler_patterns"]:
        match = re.search(kalip, clue, re.IGNORECASE)
        if match:
            uyari.append(f"dolgu kalıbı: '{match.group()}'")
            break

    if obj.get("style") not in ("duz", "zipir", None):
        uyari.append(f"style değeri tanınmıyor: {obj['style']}")

    return hata, uyari


def main():
    p = argparse.ArgumentParser(description="Üretilen ipuçlarını kaynağa karşı denetler.")
    p.add_argument("dosya", help="Denetlenecek JSONL")
    p.add_argument("--harf", "--letter", required=True, dest="harf", help="Beklenen harf (örn: ç, h)")
    p.add_argument("--locale", choices=["tr", "en"], default="tr", help="Dil / bölge ayarı (varsayılan: tr)")
    p.add_argument("--goster", "--show", dest="goster",
                   choices=["hata", "uyari", "hepsi", "error", "warning", "all"],
                   help="Bulguları tek tek listele")
    p.add_argument("--temiz-cikti", "--clean-out", dest="temiz_cikti",
                   help="Yalnızca hatasız satırları bu dosyaya yaz")
    args = p.parse_args()

    # Alias normalizasyonu
    show_map = {"error": "hata", "warning": "uyari", "all": "hepsi"}
    goster = show_map.get(args.goster, args.goster)

    locale = args.locale
    cfg = LOCALE_CONFIG[locale]
    harf = to_lower(args.harf, locale)[0]
    sozluk = sozlugu_yukle(harf, cfg)

    satirlar, bozuk_json = [], 0
    with open(args.dosya, encoding="utf-8") as f:
        for i, satir in enumerate(f, 1):
            if not satir.strip():
                continue
            try:
                satirlar.append((i, json.loads(satir)))
            except json.JSONDecodeError as e:
                bozuk_json += 1
                print(f"  satır {i}: JSON bozuk — {e}")

    hatali, uyarili, temiz = [], [], []
    hata_turleri, uyari_turleri = Counter(), Counter()

    for no, obj in satirlar:
        h, u = satiri_denetle(obj, sozluk, harf, locale=locale)
        for x in h:
            hata_turleri[x.split(":")[0].split("—")[0].strip()] += 1
        for x in u:
            uyari_turleri[x.split(":")[0].split("(")[0].strip()] += 1
        if h:
            hatali.append((no, obj, h, u))
        else:
            temiz.append(obj)
            if u:
                uyarili.append((no, obj, u))

    ipuclari = Counter()
    uzunluklar = []
    stiller = Counter()
    for _, o in satirlar:
        if not o.get("skip") and o.get("clue"):
            ipuclari[to_lower(o["clue"].strip(), locale)] += 1
            uzunluklar.append(len(o["clue"].split()))
            stiller[o.get("style", "belirtilmemiş")] += 1
    tekrar_ipucu = {k: v for k, v in ipuclari.items() if v > 1}

    skip_say = sum(1 for _, o in satirlar if o.get("skip"))
    uretilen = len(satirlar) - skip_say

    min_t = cfg["min_target_words"]
    max_t = cfg["max_target_words"]
    max_w = cfg["max_words"]

    print("=" * 70)
    print(f"DENETİM — {args.dosya} (locale: {locale})")
    print("=" * 70)
    print(f"  Toplam satır          : {len(satirlar)}  (bozuk JSON: {bozuk_json})")
    print(f"  Üretilen ipucu        : {uretilen}")
    print(f"  Atlanan (skip)        : {skip_say}")
    print(f"  HATALI (yayına giremez): {len(hatali)}")
    print(f"  Uyarılı (gözden geçir) : {len(uyarili)}")
    print(f"  Tertemiz               : {len(temiz) - len(uyarili)}")

    if hata_turleri:
        print("\n  --- hata türleri ---")
        for k, v in hata_turleri.most_common():
            print(f"    {k:<48}{v:>4}")
    if uyari_turleri:
        print("\n  --- uyarı türleri ---")
        for k, v in uyari_turleri.most_common():
            print(f"    {k:<48}{v:>4}")

    if uzunluklar:
        uzunluklar.sort()
        medyan = uzunluklar[len(uzunluklar) // 2]
        hedefte = sum(1 for u in uzunluklar if min_t <= u <= max_t)
        print("\n  --- uzunluk ---")
        print(f"    medyan {medyan} kelime  (hedef {min_t}-{max_t})")
        print(f"    hedef aralıkta: {hedefte}/{len(uzunluklar)}  "
              f"(%{hedefte / len(uzunluklar) * 100:.0f})")
        print(f"    {max_w} kelimeden uzun: {sum(1 for u in uzunluklar if u > max_w)}")

    if stiller:
        zipir = stiller.get("zipir", 0)
        toplam = sum(stiller.values())
        print("\n  --- stil dağılımı ---")
        print(f"    zıpır: {zipir}/{toplam} (%{zipir / toplam * 100:.0f}) — hedef ~%15")
        if stiller.get("belirtilmemiş"):
            print(f"    style alanı boş: {stiller['belirtilmemiş']}")
        if zipir / toplam > 0.25:
            print("    [!] Zıpır oranı yüksek — düz tanım varsayılan olmalı")

    if tekrar_ipucu:
        print(f"\n  [!] Birebir tekrar eden ipucu metni: {len(tekrar_ipucu)} adet")

    if goster in ("hata", "hepsi"):
        print("\n" + "=" * 70)
        print("HATALI SATIRLAR")
        print("=" * 70)
        for no, o, h, u in hatali:
            print(f"\n  satır {no}: {o.get('accepted', ['?'])[0]}")
            print(f"    ipucu: {o.get('clue', '')[:95]}")
            for x in h:
                print(f"    HATA : {x}")
            if goster == "hepsi":
                for x in u:
                    print(f"    uyarı: {x}")
    if goster in ("uyari", "hepsi"):
        print("\n" + "=" * 70)
        print("UYARILI SATIRLAR")
        print("=" * 70)
        for no, o, u in uyarili:
            print(f"\n  satır {no}: {o['accepted'][0]}")
            print(f"    ipucu: {o['clue'][:95]}")
            for x in u:
                print(f"    uyarı: {x}")
        if goster == "uyari":
            for no, o, h, u in hatali:
                if u:
                    print(f"\n  satır {no}: {o.get('accepted', ['?'])[0]} (hatalı satırda uyarı)")
                    print(f"    ipucu: {o.get('clue', '')[:95]}")
                    for x in u:
                        print(f"    uyarı: {x}")

    if args.temiz_cikti:
        with open(args.temiz_cikti, "w", encoding="utf-8") as f:
            for o in temiz:
                if not o.get("skip"):
                    f.write(json.dumps(o, ensure_ascii=False) + "\n")
        print(f"\n[+] Hatasız {sum(1 for o in temiz if not o.get('skip'))} satır "
              f"'{args.temiz_cikti}' dosyasına yazıldı.")

    sys.exit(1 if hatali or bozuk_json else 0)


if __name__ == "__main__":
    main()
