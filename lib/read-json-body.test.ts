import { describe, expect, it, vi } from "vitest";

import { MAX_BODY_BYTES, parseBodyId, readJsonBody } from "./read-json-body";

/**
 * Gerçek `Request` nesneleriyle: akış okuma, undici'nin gövde davranışı ve
 * çok baytlı karakterler ancak gerçek gövdede görülür.
 */

function requestWithBody(body: string | undefined, url = "http://localhost/api/x"): Request {
  const init: RequestInit = { method: "POST" };
  if (body !== undefined) init.body = body;
  return new Request(url, init);
}

/** Parça parça akan gövde: Content-Length yok, uzunluk akışta belli olur. */
function requestWithStream(chunks: readonly Uint8Array[], oncancel?: () => void): Request {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
    cancel() {
      oncancel?.();
    },
  });
  return new Request("http://localhost/api/x", {
    method: "POST",
    body: stream,
    duplex: "half",
  } as RequestInit);
}

/** Tam `bytes` bayt olan geçerli bir JSON nesnesi (ASCII, bayt = karakter). */
function bodyOfExactly(bytes: number): string {
  const skeleton = JSON.stringify({ padding: "" });
  return JSON.stringify({ padding: "x".repeat(bytes - skeleton.length) });
}

async function failureOf(request: Request): Promise<{ status: number; error: string }> {
  const result = await readJsonBody(request);
  if (result.ok) throw new Error("başarısızlık bekleniyordu");
  return { status: result.response.status, error: (await result.response.json()).error };
}

describe("readJsonBody — biçim", () => {
  it("gövdesiz istek boş nesne döner", async () => {
    const result = await readJsonBody(requestWithBody(undefined));

    expect(result).toEqual({ ok: true, body: {} });
  });

  it("boş ve yalnız boşluk gövdeler de boş nesnedir", async () => {
    expect(await readJsonBody(requestWithBody(""))).toEqual({ ok: true, body: {} });
    expect(await readJsonBody(requestWithBody("   \n "))).toEqual({ ok: true, body: {} });
  });

  it("geçerli JSON nesnesini olduğu gibi döner", async () => {
    const result = await readJsonBody(requestWithBody(JSON.stringify({ locale: "en", n: 7 })));

    expect(result).toEqual({ ok: true, body: { locale: "en", n: 7 } });
  });

  it("bozuk JSON 400 döner", async () => {
    expect(await failureOf(requestWithBody("{locale:"))).toEqual({
      status: 400,
      error: "Gövde geçerli JSON değil",
    });
  });

  it.each(["null", "7", '"metin"', "[]", "true"])(
    "geçerli JSON ama nesne değil (%s) 400 döner, asla 500 değil",
    async (raw) => {
      expect(await failureOf(requestWithBody(raw))).toEqual({
        status: 400,
        error: "Gövde bir JSON nesnesi olmalı",
      });
    },
  );
});

describe("readJsonBody — boyut", () => {
  it("tam 10 KB'lık geçerli gövde kabul edilir", async () => {
    const raw = bodyOfExactly(MAX_BODY_BYTES);

    expect(new TextEncoder().encode(raw).byteLength).toBe(MAX_BODY_BYTES);
    expect(await readJsonBody(requestWithBody(raw))).toEqual({ ok: true, body: JSON.parse(raw) });
  });

  it("bir bayt bile fazla olan gövde 413 ile reddedilir, çözümlenmeden", async () => {
    expect(await failureOf(requestWithBody("x".repeat(MAX_BODY_BYTES + 1)))).toEqual({
      status: 413,
      error: "Gövde çok büyük",
    });
  });

  it("içeriği geçerli JSON olsa bile sınırın üstündeki gövde 413 alır", async () => {
    expect(await failureOf(requestWithBody(bodyOfExactly(MAX_BODY_BYTES + 1)))).toEqual({
      status: 413,
      error: "Gövde çok büyük",
    });
  });

  it("Content-Length olmadan akan büyük gövde de 413 alır", async () => {
    const request = requestWithStream([
      new TextEncoder().encode("x".repeat(4_000)),
      new TextEncoder().encode("x".repeat(4_000)),
      new TextEncoder().encode("x".repeat(4_000)),
    ]);
    expect(request.headers.get("content-length")).toBeNull();

    expect((await failureOf(request)).status).toBe(413);
  });

  it("sınır aşılınca iptal TALEP edilir ama 413 iptali beklemez", async () => {
    let cancelRequested = false;
    // İptali yavaş: cancel() hiç sonuçlanmayan söz döner. Yanıt yine anında
    // gelmeli — kapanması uzayan bir akış, reddedilen isteği asılı bırakamaz.
    const request = new Request("http://localhost/api/x", {
      method: "POST",
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("x".repeat(20_000)));
        },
        cancel() {
          cancelRequested = true;
          return new Promise<void>(() => {});
        },
      }),
      duplex: "half",
    } as RequestInit);

    expect((await failureOf(request)).status).toBe(413);
    // İptal talebi fiilen işlendi; beklemeyen sadece yanıttı.
    await vi.waitFor(() => expect(cancelRequested).toBe(true));
  });

  it("parça sınırında ikiye bölünen Türkçe karakter gövdeyi bozmaz", async () => {
    const raw = JSON.stringify({ cevap: "işğiöçü" });
    const bytes = new TextEncoder().encode(raw);
    // "ç" gibi çok baytlı bir karakterin ortasından kes.
    const split = raw.indexOf("ş");
    const cut = new TextEncoder().encode(raw.slice(0, split)).byteLength + 1;

    const result = await readJsonBody(requestWithStream([bytes.slice(0, cut), bytes.slice(cut)]));

    expect(result).toEqual({ ok: true, body: { cevap: "işğiöçü" } });
  });
});

describe("readJsonBody — okunamayan gövde 400, 413 boyuta mahsustur", () => {
  it("okuma sırasında kopan akış 400 alır", async () => {
    const request = new Request("http://localhost/api/x", {
      method: "POST",
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"a":'));
          controller.error(new Error("bağlantı koptu"));
        },
      }),
      duplex: "half",
    } as RequestInit);

    expect(await failureOf(request)).toEqual({ status: 400, error: "Gövde okunamadı" });
  });

  it("kilitli akış 400 alır: getReader daha ilk satırda fırlatır", async () => {
    const request = requestWithStream([new TextEncoder().encode('{"a":1}')]);
    // Akışı başka bir okuma tutuyor (yarıda bırakılmış gibi); ikinci reader alınamaz.
    request.body!.getReader();

    expect(await failureOf(request)).toEqual({ status: 400, error: "Gövde okunamadı" });
  });

  it("geçersiz UTF-8 baytları 400 alır: bozuk bayt sessizce düzeltilmez", async () => {
    // 0xFF ve 0xFE geçerli UTF-8'de tek başına hiçbir yerde bulunmaz; eski
    // çözücü bunları sessizce değiştirme karakterine çevirip gövdeyi
    // "kabul edilebilir" gösteriyordu.
    const request = requestWithStream([new Uint8Array([0xff, 0xfe, 0x7f])]);

    expect(await failureOf(request)).toEqual({ status: 400, error: "Gövde okunamadı" });
  });
});

describe("readJsonBody — derin gövde", () => {
  it("kap altında derin iç içe nesne bozulmadan taşınır", async () => {
    let raw = "1";
    for (let depth = 0; depth < 100; depth++) raw = `{"a":${raw}}`;

    const result = await readJsonBody(requestWithBody(raw));

    expect(result.ok).toBe(true);
    // En dipteki değer okunabilsin: yapı taşınmamış.
    let node: unknown = result.ok ? result.body : null;
    for (let depth = 0; depth < 100; depth++) {
      node = (node as Record<string, unknown>).a;
    }
    expect(node).toBe(1);
  });
});

describe("parseBodyId", () => {
  it("pozitif tam sayılar kabul edilir", () => {
    expect(parseBodyId(1)).toBe(1);
    expect(parseBodyId(42)).toBe(42);
    expect(parseBodyId(2_147_483_647)).toBe(2_147_483_647);
  });

  it.each([0, -1, 1.5, 2_147_483_648, Number.NaN, Number.POSITIVE_INFINITY])(
    "aralık dışı ya da tam sayı olmayan değer (%p) reddedilir",
    (value) => {
      expect(parseBodyId(value)).toBeNull();
    },
  );

  it.each(["3", null, undefined, true, [], {}])("sayı olmayan değer (%p) reddedilir", (value) => {
    expect(parseBodyId(value)).toBeNull();
  });
});
