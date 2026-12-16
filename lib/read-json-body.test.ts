import { describe, expect, it, vi } from "vitest";

import { MAX_BODY_BYTES, parseBodyId, readJsonBody } from "./read-json-body";

/**
 * Exercises real `Request` objects for streaming, undici body behavior, and
 * split multi-byte UTF-8 characters.
 */

function requestWithBody(body: string | undefined, url = "http://localhost/api/x"): Request {
  const init: RequestInit = { method: "POST" };
  if (body !== undefined) init.body = body;
  return new Request(url, init);
}

/** Chunked stream body with no Content-Length header. */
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

/** Valid ASCII JSON object of exact byte length. */
function bodyOfExactly(bytes: number): string {
  const skeleton = JSON.stringify({ padding: "" });
  return JSON.stringify({ padding: "x".repeat(bytes - skeleton.length) });
}

async function failureOf(request: Request): Promise<{ status: number; error: string }> {
  const result = await readJsonBody(request);
  if (result.ok) throw new Error("expected failure");
  return { status: result.response.status, error: (await result.response.json()).error };
}

describe("readJsonBody — shape", () => {
  it("returns an empty object for a bodyless request", async () => {
    const result = await readJsonBody(requestWithBody(undefined));

    expect(result).toEqual({ ok: true, body: {} });
  });

  it("treats empty and whitespace-only bodies as an empty object", async () => {
    expect(await readJsonBody(requestWithBody(""))).toEqual({ ok: true, body: {} });
    expect(await readJsonBody(requestWithBody("   \n "))).toEqual({ ok: true, body: {} });
  });

  it("returns a valid JSON object as-is", async () => {
    const result = await readJsonBody(requestWithBody(JSON.stringify({ locale: "en", n: 7 })));

    expect(result).toEqual({ ok: true, body: { locale: "en", n: 7 } });
  });

  it("returns 400 for malformed JSON", async () => {
    expect(await failureOf(requestWithBody("{locale:"))).toEqual({
      status: 400,
      error: "Request body is not valid JSON",
    });
  });

  it.each(["null", "7", '"text"', "[]", "true"])(
    "returns 400 (never 500) for valid JSON that is not an object (%s)",
    async (raw) => {
      expect(await failureOf(requestWithBody(raw))).toEqual({
        status: 400,
        error: "Request body must be a JSON object",
      });
    },
  );
});

describe("readJsonBody — size", () => {
  it("accepts a valid body of exactly 10 KB", async () => {
    const raw = bodyOfExactly(MAX_BODY_BYTES);

    expect(new TextEncoder().encode(raw).byteLength).toBe(MAX_BODY_BYTES);
    expect(await readJsonBody(requestWithBody(raw))).toEqual({ ok: true, body: JSON.parse(raw) });
  });

  it("rejects even 1 byte over the limit with 413 without parsing", async () => {
    expect(await failureOf(requestWithBody("x".repeat(MAX_BODY_BYTES + 1)))).toEqual({
      status: 413,
      error: "Request body too large",
    });
  });

  it("rejects valid JSON above the size limit with 413", async () => {
    expect(await failureOf(requestWithBody(bodyOfExactly(MAX_BODY_BYTES + 1)))).toEqual({
      status: 413,
      error: "Request body too large",
    });
  });

  it("rejects oversized streamed body without Content-Length with 413", async () => {
    const request = requestWithStream([
      new TextEncoder().encode("x".repeat(4_000)),
      new TextEncoder().encode("x".repeat(4_000)),
      new TextEncoder().encode("x".repeat(4_000)),
    ]);
    expect(request.headers.get("content-length")).toBeNull();

    expect((await failureOf(request)).status).toBe(413);
  });

  it("requests stream cancellation on overflow without waiting for cancel() to resolve", async () => {
    let cancelRequested = false;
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
    await vi.waitFor(() => expect(cancelRequested).toBe(true));
  });

  it("decodes multi-byte Turkish characters split across chunk boundaries", async () => {
    const raw = JSON.stringify({ cevap: "işğiöçü" });
    const bytes = new TextEncoder().encode(raw);
    const split = raw.indexOf("ş");
    const cut = new TextEncoder().encode(raw.slice(0, split)).byteLength + 1;

    const result = await readJsonBody(requestWithStream([bytes.slice(0, cut), bytes.slice(cut)]));

    expect(result).toEqual({ ok: true, body: { cevap: "işğiöçü" } });
  });
});

describe("readJsonBody — unreadable bodies return 400 (413 is for size only)", () => {
  it("returns 400 when stream errors mid-read", async () => {
    const request = new Request("http://localhost/api/x", {
      method: "POST",
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"a":'));
          controller.error(new Error("connection dropped"));
        },
      }),
      duplex: "half",
    } as RequestInit);

    expect(await failureOf(request)).toEqual({ status: 400, error: "Could not read request body" });
  });

  it("returns 400 when stream is already locked", async () => {
    const request = requestWithStream([new TextEncoder().encode('{"a":1}')]);
    request.body!.getReader();

    expect(await failureOf(request)).toEqual({ status: 400, error: "Could not read request body" });
  });

  it("returns 400 on invalid UTF-8 bytes instead of replacing them silently", async () => {
    const request = requestWithStream([new Uint8Array([0xff, 0xfe, 0x7f])]);

    expect(await failureOf(request)).toEqual({ status: 400, error: "Could not read request body" });
  });
});

describe("readJsonBody — deep nesting", () => {
  it("preserves deeply nested objects within the size cap", async () => {
    let raw = "1";
    for (let depth = 0; depth < 100; depth++) raw = `{"a":${raw}}`;

    const result = await readJsonBody(requestWithBody(raw));

    expect(result.ok).toBe(true);
    let node: unknown = result.ok ? result.body : null;
    for (let depth = 0; depth < 100; depth++) {
      node = (node as Record<string, unknown>).a;
    }
    expect(node).toBe(1);
  });
});

describe("parseBodyId", () => {
  it("accepts positive integers within Postgres integer range", () => {
    expect(parseBodyId(1)).toBe(1);
    expect(parseBodyId(42)).toBe(42);
    expect(parseBodyId(2_147_483_647)).toBe(2_147_483_647);
  });

  it.each([0, -1, 1.5, 2_147_483_648, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects out-of-range or non-integer numbers (%p)",
    (value) => {
      expect(parseBodyId(value)).toBeNull();
    },
  );

  it.each(["3", null, undefined, true, [], {}])("rejects non-number values (%p)", (value) => {
    expect(parseBodyId(value)).toBeNull();
  });
});
