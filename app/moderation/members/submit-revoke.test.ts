import { describe, expect, it, vi } from "vitest";

import {
  fetchRevokePreview,
  revokeEndpointUrl,
  submitRevoke,
} from "./submit-revoke";

describe("revokeEndpointUrl", () => {
  it("encodes the member id segment safely", () => {
    expect(revokeEndpointUrl("user/with space")).toBe(
      "/api/moderation/members/user%2Fwith%20space/revoke",
    );
  });
});

describe("fetchRevokePreview", () => {
  it("parses a valid preview payload", async () => {
    const payload = {
      status: "ok",
      memberId: "u1",
      displayName: "Deniz K.",
      alreadyRevoked: false,
      reportsCount: 4,
      reviewsCount: 9,
      changesUndone: 2,
      changesManual: 1,
      changesQuarantined: 1,
      manualQuestions: [{ questionId: 12, locale: "tr" as const, letter: "k", clue: "Kitap rafı" }],
    };

    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
    const result = await fetchRevokePreview("u1", { fetchImpl: fetchImpl as unknown as typeof fetch });

    expect(result).toEqual({ ok: true, value: payload });
  });

  it("carries Retry-After on 429 and rejects invalid bodies without throwing", async () => {
    const limited = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "too many" }), {
          status: 429,
          headers: { "Retry-After": "28" },
        }),
    );
    expect(
      await fetchRevokePreview("u1", { fetchImpl: limited as unknown as typeof fetch }),
    ).toEqual({
      ok: false,
      reason: "http",
      status: 429,
      retryAfterSeconds: 28,
    });

    const malformed = vi.fn(
      async () => new Response(JSON.stringify({ status: "ok", reportsCount: -1 }), { status: 200 }),
    );
    expect(
      await fetchRevokePreview("u1", { fetchImpl: malformed as unknown as typeof fetch }),
    ).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("aborts and reports timeout when the server hangs", async () => {
    const hanging = vi.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );

    const result = await fetchRevokePreview("u1", {
      fetchImpl: hanging as unknown as typeof fetch,
      timeoutMs: 15,
    });

    expect(result).toEqual({ ok: false, reason: "timeout" });
  });
});

describe("submitRevoke", () => {
  it("parses revoked and already_revoked answers and rejects garbled payloads", async () => {
    const payload = {
      status: "revoked",
      reportsReverted: 3,
      reviewsReverted: 5,
      changesUndone: 1,
      changesManual: 1,
      changesQuarantined: 2,
      manualQuestions: [{ questionId: 7, locale: "tr" as const, letter: "ş", clue: "Yağmur siperi" }],
    };

    const expected = {
      reportsCount: 3,
      reviewsCount: 5,
      changesUndone: 1,
      changesManual: 1,
      changesQuarantined: 2,
    };
    const okFetch = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
    expect(
      await submitRevoke("u1", expected, { fetchImpl: okFetch as unknown as typeof fetch }),
    ).toEqual({ ok: true, value: payload });
    // The confirmation's five counts travel with the request.
    const [, init] = okFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ expected });

    const badFetch = vi.fn(
      async () => new Response(JSON.stringify({ status: "unknown" }), { status: 200 }),
    );
    expect(
      await submitRevoke("u1", expected, { fetchImpl: badFetch as unknown as typeof fetch }),
    ).toEqual({ ok: false, reason: "invalid" });
  });

  it("hands the validated body of a 409 back as plan_changed, and refuses a garbled one", async () => {
    const expected = {
      reportsCount: 1,
      reviewsCount: 0,
      changesUndone: 0,
      changesManual: 0,
      changesQuarantined: 0,
    };
    const body = {
      status: "plan_changed",
      reportsCount: 1,
      reviewsCount: 0,
      changesUndone: 1,
      changesManual: 0,
      changesQuarantined: 1,
      manualQuestions: [],
    };
    const changed = vi.fn(async () => new Response(JSON.stringify(body), { status: 409 }));
    expect(
      await submitRevoke("u1", expected, { fetchImpl: changed as unknown as typeof fetch }),
    ).toEqual({ ok: true, value: body });

    const garbled = vi.fn(async () => new Response(JSON.stringify({ x: 1 }), { status: 409 }));
    expect(
      await submitRevoke("u1", expected, { fetchImpl: garbled as unknown as typeof fetch }),
    ).toEqual({ ok: false, reason: "http", status: 409 });
  });
});
