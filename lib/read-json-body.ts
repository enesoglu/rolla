/**
 * API gövdesinin TEK okuma yolu ve gövde limitleri. Uç nokta başına ayrı
 * okuma kodu yazmak, hangisinin hangi limiti koyduğunu takip edilemez
 * yapıyor; buradaki kurallar her gövde okuyan uç noktada aynı sıradadır.
 *
 * Sıra (planladığı gibi, uç noktada 401/403/429'dan sonra):
 *  1. boyut: 10 KB üstü gövde ÇÖZÜMLENMEDEN reddedilir (413). Content-Length'a
 *     güvenilmez — istemci yanlış yazabilir ya da parça parça akıtabilir;
 *     sayaç akışın kendisinden tutulur. Üst limit aşılınca akışın iptali
 *     yalnız TALEP edilir, yanıtı bekletmez: yavaş bir istemci 413'ü yine
 *     anında alır.
 *  2. biçim: okunamayan gövde (kilitli ya da okumada kopan akış, geçersiz
 *     UTF-8 baytları) 400 — 413 yalnız boyut içindir, "okuyamadım" demek
 *     "çok büyük" demek değil. Geçerli JSON ama nesne değilse (`null`, `7`,
 *     `[]`, `"x"`) de 400 — eski kodlar bunları `as` ile tipliyor ve 500'e
 *     kadar gidiyordu. Bozuk baytı sessizce düzeltip (TextDecoder'ın
 *     yerine-koyması) anlamı değişen bir gövdeyi kabul etmek yerine fatal
 *     çözücüyle reddedilir.
 *  3. alan limitleri: gövde id'leri `parseBodyId` ile — pozitif tam sayı ve
 *     Postgres `integer` aralığında değilse 400, yoksa sorgu kotası ve satır
 *     kilitleri yanlış id'ler için harcanıyor.
 *
 * Boş gövde boş nesnedir: gövde göndermeyen istemci eskiden de oyunu
 * kurardı (gövdesiz istek Türkçe demektir); bu davranış değişmez.
 */
import { NextResponse } from "next/server";

import { MAX_ROW_ID } from "./moderation-types";

/** Gövde üst sınırı: 10 KB. Üstü 413; budanmaz, kırpılan veri veri değildir. */
export const MAX_BODY_BYTES = 10 * 1024;

export type ReadJsonBodyResult =
  | { ok: true; body: Record<string, unknown> }
  /** Route'tan olduğu gibi döner: 413 (çok büyük) ya da 400 (biçim). */
  | { ok: false; response: NextResponse };

/** Akıştan okumanun üç olası sonu: metin, sınır aşımı, okunamama. */
type CappedText = { ok: true; text: string } | { tooLarge: true } | { unreadable: true };

/**
 * Gövdeyi akıştan okur, `MAX_BODY_BYTES` ile keser.
 *
 * Okunamama (kilitli akış — `getReader` daha ilk satırda fırlatabilir —
 * okumada kopma, geçersiz UTF-8) tek sonuçtur: yarım ya da bozuk gövdeyi
 * çözümlemeye çalışmak yanlış olur; 400 ile reddedilir. İstemcisi kopan
 * istemci yanıtı zaten duymaz.
 */
async function readCappedText(request: Request): Promise<CappedText> {
  if (request.body === null) return { ok: true, text: "" };

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        // İptali bekleme: yavaşça kapanan bir akış 413'ü geciktirmesin.
        reader.cancel().catch(() => {});
        return { tooLarge: true };
      }
      chunks.push(value);
    }
  } catch {
    return { unreadable: true };
  }

  // Tek parçaya birleştirip çöz: çok baytlı karakter yarıda kalabilir,
  // TextDecoder birleşik baytlar üzerinde doğru sonu verir. `fatal`: bozuk
  // baytta sessizce karakter koymak yerine fırlatsın — istemcinin yazdığı
  // metin, değiştirilmiş haliyle değil, olduğu gibi ya reddedilir ya geçer.
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { unreadable: true };
  }
}

export async function readJsonBody(request: Request): Promise<ReadJsonBodyResult> {
  const raw = await readCappedText(request);
  if ("tooLarge" in raw) {
    return { ok: false, response: NextResponse.json({ error: "Gövde çok büyük" }, { status: 413 }) };
  }
  if ("unreadable" in raw) {
    return { ok: false, response: NextResponse.json({ error: "Gövde okunamadı" }, { status: 400 }) };
  }
  const text = raw.text;

  if (text.trim() === "") {
    return { ok: true, body: {} };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Gövde geçerli JSON değil" }, { status: 400 }),
    };
  }

  // `null`, sayı, dizi, dizge de geçerli JSON'dur ama istek gövdesi değildir.
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Gövde bir JSON nesnesi olmalı" }, { status: 400 }),
    };
  }

  return { ok: true, body: parsed as Record<string, unknown> };
}

/**
 * Gövdeden gelen satır id'si: pozitif tam sayı ve Postgres `integer`
 * aralığında — sınırın tek kaynağı lib/moderation-types.ts `MAX_ROW_ID`;
 * URL id'leri (parseRowId) de aynı sayıya bakar. Başka her şey (kesikli
 * sayı, dizge, null, eksik) 400 yoluna gider; sorgu, var olmayan bir
 * id'yi aramakla meşgul edilmez.
 */
export function parseBodyId(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_ROW_ID
    ? value
    : null;
}
