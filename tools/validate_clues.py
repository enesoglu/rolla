"""
Üretilen ipuçlarının programatik denetimi.

Üretim aşaması bir LLM olduğu için çıktının kurallara uyduğu VARSAYILAMAZ.
Bu araç her satırı kaynak sözlüğe karşı doğrular ve insan gözünün
yakalayamayacağı yapısal hataları bulur.

Kullanım:
    python tools/validate_clues.py data/c_pilot_clues.jsonl --harf ç
    python tools/validate_clues.py data/c_pilot_clues.jsonl --harf ç --goster hata
    python tools/validate_clues.py data/c_pilot_clues.jsonl --harf ç --temiz-cikti data/c_pilot_ok.jsonl

HATA = yayına giremez. UYARI = gözden geçir, karar senin.
"""

import argparse
import json
import os
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from typing import Dict, List, Optional

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
CLEAN_DIR = os.path.join(PROJECT_ROOT, "data", "tdk_temiz")

IN_SCOPE_LETTERS = set("abcçdefghiklmnoöprsştuüvyz")

# Ölçüm: sorular 2-12 kelime, çoğu 5-9. Üst sınır aşılırsa uyar.
MAX_WORDS = 12
HEDEF_ARALIK = (5, 9)

# Tanımı şişiren dolgu kalıpları — kısaltınca aynı bilgi kalır
DOLGU_KALIPLARI = [
    r"için kullanılan", r"verilen ad", r"verilen isim", r"olarak bilinen",
    r"\byarayan\b", r"Hem\b.+\bhem de\b", r"olarak adlandırılan",
    r"olarak tanımlanan", r"anlamına gelen",
]


def turkish_lower(text: str) -> str:
    return text.translate(str.maketrans({"I": "ı", "İ": "i"})).lower() if text else ""


def fold(text: str) -> str:
    """Karşılaştırma için: küçük harf + aksan sadeleştirme."""
    d = unicodedata.normalize("NFD", turkish_lower(text))
    return unicodedata.normalize("NFC", "".join(c for c in d if unicodedata.category(c) != "Mn"))


def _ortak_onek(a: str, b: str) -> int:
    n = 0
    for x, y in zip(a, b):
        if x != y:
            break
        n += 1
    return n


def kok_siziyor_mu(cevap: str, metin: str) -> Optional[str]:
    """Metinde cevabın kökünü ele veren kelime varsa onu döner."""
    c = fold(cevap)
    for kelime in re.findall(r"\w+", fold(metin)):
        lcp = _ortak_onek(c, kelime)
        if lcp >= 4 or (lcp >= 3 and lcp >= 0.6 * min(len(c), len(kelime))):
            return kelime
    return None


def sozlugu_yukle(harf: str) -> Dict[int, dict]:
    yol = os.path.join(CLEAN_DIR, f"{harf}.jsonl")
    if not os.path.exists(yol):
        sys.exit(f"Kaynak havuz bulunamadı: {yol}\nÖnce tools/tdk_refine.py çalıştırın.")
    kayitlar = {}
    with open(yol, encoding="utf-8") as f:
        for satir in f:
            if satir.strip():
                r = json.loads(satir)
                kayitlar[r["madde_id"]] = r
    return kayitlar


def satiri_denetle(obj: dict, sozluk: Dict[int, dict], harf: str) -> tuple:
    """(hatalar, uyarilar) döner."""
    hata, uyari = [], []

    if obj.get("skip"):
        if not obj.get("source_madde_id"):
            hata.append("skip kaydında source_madde_id yok")
        if not obj.get("reason"):
            uyari.append("skip kaydında gerekçe yok")
        return hata, uyari

    for alan in ("letter", "clue", "accepted", "difficulty", "source_madde_id"):
        if alan not in obj:
            hata.append(f"eksik alan: {alan}")
    if hata:
        return hata, uyari

    clue, kabul = obj["clue"], obj["accepted"]

    if obj["letter"] != harf:
        hata.append(f"letter '{obj['letter']}', beklenen '{harf}'")
    if obj["letter"] not in IN_SCOPE_LETTERS:
        hata.append(f"kapsam dışı harf: {obj['letter']}")
    if not isinstance(obj["difficulty"], int) or not 1 <= obj["difficulty"] <= 3:
        hata.append(f"difficulty geçersiz: {obj['difficulty']}")

    if not isinstance(kabul, list) or not kabul:
        hata.append("accepted boş veya liste değil")
        return hata, uyari

    cevap = kabul[0]
    if turkish_lower(cevap)[0] != harf:
        hata.append(f"kanonik cevap '{cevap}' '{harf}' ile başlamıyor")

    # Kaynak eşleşmesi — uydurulmuş madde_id veya kaydırılmış eşleme yakalanır
    kaynak = sozluk.get(obj["source_madde_id"])
    if kaynak is None:
        hata.append(f"source_madde_id {obj['source_madde_id']} havuzda yok")
    elif turkish_lower(kaynak["madde"]) != turkish_lower(cevap):
        hata.append(f"cevap '{cevap}' ≠ kaynak madde '{kaynak['madde']}' (id {obj['source_madde_id']})")

    # Kök sızıntısı — oyunu doğrudan bozar
    sizan = kok_siziyor_mu(cevap, clue)
    if sizan:
        hata.append(f"ipucu cevabın kökünü sızdırıyor: '{sizan}'")

    # Alternatif cevap istisnadır. Mekanik türevler (çoğul, mastar/fiil-isim)
    # işe yaramaz ve bir kez 1.100+ adet üretildiği için burada yakalanır.
    for alt in kabul[1:]:
        fa, fc = fold(alt).replace(" ", ""), fold(cevap).replace(" ", "")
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

    n = len(clue.split())
    if n > MAX_WORDS:
        uyari.append(f"ipucu üst sınırdan uzun ({n} kelime, sınır {MAX_WORDS})")
    if clue.rstrip().endswith("."):
        uyari.append("ipucu nokta ile bitiyor (ipucunda sonda nokta bulunmaz)")

    for kalip in DOLGU_KALIPLARI:
        if re.search(kalip, clue, re.IGNORECASE):
            uyari.append(f"dolgu kalıbı: '{re.search(kalip, clue, re.IGNORECASE).group()}'")
            break

    if obj.get("style") not in ("duz", "zipir", None):
        uyari.append(f"style değeri tanınmıyor: {obj['style']}")

    return hata, uyari


def main():
    p = argparse.ArgumentParser(description="Üretilen ipuçlarını kaynağa karşı denetler.")
    p.add_argument("dosya", help="Denetlenecek JSONL")
    p.add_argument("--harf", required=True, help="Beklenen harf (örn: ç)")
    p.add_argument("--goster", choices=["hata", "uyari", "hepsi"], help="Bulguları tek tek listele")
    p.add_argument("--temiz-cikti", help="Yalnızca hatasız satırları bu dosyaya yaz")
    args = p.parse_args()

    harf = turkish_lower(args.harf)[0]
    sozluk = sozlugu_yukle(harf)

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
        h, u = satiri_denetle(obj, sozluk, harf)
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

    # Toplu kontroller.
    # NOT: aynı cevabın birden çok sorusu olması SORUN DEĞİL — oyunda bir
    # harften tek soru çıkıyor. Sadece birebir aynı ipucu metni tekrarı hatadır.
    ipuclari = Counter()
    uzunluklar = []
    stiller = Counter()
    for _, o in satirlar:
        if not o.get("skip") and o.get("clue"):
            ipuclari[o["clue"].strip().lower()] += 1
            uzunluklar.append(len(o["clue"].split()))
            stiller[o.get("style", "belirtilmemiş")] += 1
    tekrar_ipucu = {k: v for k, v in ipuclari.items() if v > 1}

    skip_say = sum(1 for _, o in satirlar if o.get("skip"))
    uretilen = len(satirlar) - skip_say

    print("=" * 70)
    print(f"DENETİM — {args.dosya}")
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
        hedefte = sum(1 for u in uzunluklar if HEDEF_ARALIK[0] <= u <= HEDEF_ARALIK[1])
        print("\n  --- uzunluk ---")
        print(f"    medyan {medyan} kelime  (hedef {HEDEF_ARALIK[0]}-{HEDEF_ARALIK[1]})")
        print(f"    hedef aralıkta: {hedefte}/{len(uzunluklar)}  "
              f"(%{hedefte / len(uzunluklar) * 100:.0f})")
        print(f"    {MAX_WORDS} kelimeden uzun: {sum(1 for u in uzunluklar if u > MAX_WORDS)}")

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

    if args.goster in ("hata", "hepsi"):
        print("\n" + "=" * 70)
        print("HATALI SATIRLAR")
        print("=" * 70)
        for no, o, h, u in hatali:
            print(f"\n  satır {no}: {o.get('accepted', ['?'])[0]}")
            print(f"    ipucu: {o.get('clue', '')[:95]}")
            for x in h:
                print(f"    HATA : {x}")
    if args.goster in ("uyari", "hepsi"):
        print("\n" + "=" * 70)
        print("UYARILI SATIRLAR")
        print("=" * 70)
        for no, o, u in uyarili:
            print(f"\n  satır {no}: {o['accepted'][0]}")
            print(f"    ipucu: {o['clue'][:95]}")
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
