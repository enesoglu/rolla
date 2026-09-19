import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseResolveResponse, resolveUrl, submitResolve } from "./submit-resolve";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const asFetch = (fn: unknown) => fn as typeof fetch;
const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("resolveUrl", () => {
  it("points at the endpoint of the report and action", () => {
    expect(resolveUrl(42, "reject")).toBe("/api/moderasyon/reports/42/reject");
    expect(resolveUrl(42, "pull")).toBe("/api/moderasyon/reports/42/pull");
  });
});

describe("parseResolveResponse", () => {
  it("accepts a known status", () => {
    expect(parseResolveResponse({ status: "resolved" })).toEqual({ status: "resolved" });
    expect(parseResolveResponse({ status: "already_resolved" })).toEqual({
      status: "already_resolved",
    });
  });

  it("keeps the extra fields a pull answers with", () => {
    expect(
      parseResolveResponse({ status: "resolved", closedReportIds: [1, 2], revisionId: 9 }),
    ).toEqual({ status: "resolved", closedReportIds: [1, 2], revisionId: 9 });
    expect(parseResolveResponse({ status: "already_in_status", currentStatus: "retired" })).toEqual({
      status: "already_in_status",
      currentStatus: "retired",
    });
  });

  it("rejects anything without a known status", () => {
    for (const bad of [null, undefined, "resolved", 7, {}, { status: "nope" }, { status: 1 }]) {
      expect(parseResolveResponse(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe("submitResolve", () => {
  it("posts to the report's endpoint and returns what the server answered", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ status: "resolved" }));

    const result = await submitResolve(42, "reject", {}, { fetchImpl: asFetch(fetchImpl) });

    expect(result).toEqual({ ok: true, response: { status: "resolved" } });
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/moderasyon/reports/42/reject",
      expect.objectContaining({ method: "POST", body: "{}" }),
    );
  });

  it("sends the pull target in the body", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ status: "resolved", closedReportIds: [42], revisionId: 3 }),
    );

    const result = await submitResolve(42, "pull", { status: "retired" }, { fetchImpl: asFetch(fetchImpl) });

    expect(result).toMatchObject({ ok: true, response: { status: "resolved" } });
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/moderasyon/reports/42/pull",
      expect.objectContaining({ body: JSON.stringify({ status: "retired" }) }),
    );
  });

  it("treats already_resolved as an answer, not a failure", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ status: "already_resolved" }));

    const result = await submitResolve(42, "reject", {}, { fetchImpl: asFetch(fetchImpl) });

    expect(result).toEqual({ ok: true, response: { status: "already_resolved" } });
  });

  it("turns a non-2xx answer into a failure that keeps the status", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: "moderator role required" }, 403));

    const result = await submitResolve(42, "reject", {}, { fetchImpl: asFetch(fetchImpl) });

    expect(result).toEqual({ ok: false, reason: "http", status: 403 });
  });

  it("turns a network error into a failure instead of throwing", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });

    const result = await submitResolve(42, "reject", {}, { fetchImpl: asFetch(fetchImpl) });

    expect(result).toEqual({ ok: false, reason: "network" });
  });

  it("turns a 2xx answer with a garbled body into a failure, never a success", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ unexpected: true }));

    const result = await submitResolve(42, "reject", {}, { fetchImpl: asFetch(fetchImpl) });

    expect(result).toEqual({ ok: false, reason: "invalid" });
  });
});
