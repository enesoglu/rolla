/**
 * Client HTTP requests for previewing (GET) and executing (POST) member
 * contribution revocation. Follows the same non-throwing timeout + Retry-After
 * contract as `lib/post-json.ts`.
 */
import {
  REQUEST_TIMEOUT_MS,
  type RequestOptions,
  type RequestResult,
} from "../../../lib/post-json";
import type { ManualLookQuestion, RevokeCounts } from "../../../lib/revoke-contributions";

export type RevokePreviewPayload = {
  status: "ok";
  memberId: string;
  displayName: string;
  alreadyRevoked: boolean;
  reportsCount: number;
  reviewsCount: number;
  changesUndone: number;
  changesManual: number;
  changesQuarantined: number;
  manualQuestions: ManualLookQuestion[];
};

export type RevokeExecutePayload = {
  status: "revoked" | "already_revoked";
  reportsReverted: number;
  reviewsReverted: number;
  changesUndone: number;
  changesManual: number;
  changesQuarantined: number;
  manualQuestions: ManualLookQuestion[];
};

/** The server's 409: the plan changed after the preview; nothing was written. */
export type RevokePlanChangedPayload = {
  status: "plan_changed";
  reportsCount: number;
  reviewsCount: number;
  changesUndone: number;
  changesManual: number;
  changesQuarantined: number;
  manualQuestions: ManualLookQuestion[];
};

export type RevokeSubmitPayload = RevokeExecutePayload | RevokePlanChangedPayload;

export function revokeEndpointUrl(memberId: string): string {
  return `/api/moderation/members/${encodeURIComponent(memberId)}/revoke`;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function parseManualQuestions(value: unknown): ManualLookQuestion[] | null {
  if (!Array.isArray(value)) return null;
  const out: ManualLookQuestion[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return null;
    const rec = item as Record<string, unknown>;
    if (
      typeof rec.questionId !== "number" ||
      !Number.isInteger(rec.questionId) ||
      rec.questionId < 1 ||
      (rec.locale !== "tr" && rec.locale !== "en") ||
      typeof rec.letter !== "string" ||
      typeof rec.clue !== "string"
    ) {
      return null;
    }
    out.push({
      questionId: rec.questionId,
      locale: rec.locale,
      letter: rec.letter,
      clue: rec.clue,
    });
  }
  return out;
}

export function parseRevokePreview(json: unknown): RevokePreviewPayload | null {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
  const rec = json as Record<string, unknown>;
  if (rec.status !== "ok") return null;
  if (typeof rec.memberId !== "string" || typeof rec.displayName !== "string") return null;
  if (typeof rec.alreadyRevoked !== "boolean") return null;
  if (
    !isNonNegativeInt(rec.reportsCount) ||
    !isNonNegativeInt(rec.reviewsCount) ||
    !isNonNegativeInt(rec.changesUndone) ||
    !isNonNegativeInt(rec.changesManual) ||
    !isNonNegativeInt(rec.changesQuarantined)
  ) {
    return null;
  }
  const manualQuestions = parseManualQuestions(rec.manualQuestions);
  if (manualQuestions === null) return null;

  return {
    status: "ok",
    memberId: rec.memberId,
    displayName: rec.displayName,
    alreadyRevoked: rec.alreadyRevoked,
    reportsCount: rec.reportsCount,
    reviewsCount: rec.reviewsCount,
    changesUndone: rec.changesUndone,
    changesManual: rec.changesManual,
    changesQuarantined: rec.changesQuarantined,
    manualQuestions,
  };
}

export function parseRevokeExecute(json: unknown): RevokeExecutePayload | null {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
  const rec = json as Record<string, unknown>;
  if (rec.status !== "revoked" && rec.status !== "already_revoked") return null;
  if (
    !isNonNegativeInt(rec.reportsReverted) ||
    !isNonNegativeInt(rec.reviewsReverted) ||
    !isNonNegativeInt(rec.changesUndone) ||
    !isNonNegativeInt(rec.changesManual) ||
    !isNonNegativeInt(rec.changesQuarantined)
  ) {
    return null;
  }
  const manualQuestions = parseManualQuestions(rec.manualQuestions);
  if (manualQuestions === null) return null;

  return {
    status: rec.status,
    reportsReverted: rec.reportsReverted,
    reviewsReverted: rec.reviewsReverted,
    changesUndone: rec.changesUndone,
    changesManual: rec.changesManual,
    changesQuarantined: rec.changesQuarantined,
    manualQuestions,
  };
}

export async function fetchRevokePreview(
  memberId: string,
  { fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS }: RequestOptions = {},
): Promise<RequestResult<RevokePreviewPayload>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(revokeEndpointUrl(memberId), {
      method: "GET",
      signal: controller.signal,
    });

    if (!res.ok) {
      const header = res.status === 429 ? (res.headers.get("Retry-After") ?? "") : "";
      const retryAfter = /^\d{1,4}$/.test(header) ? Number(header) : 0;
      return {
        ok: false,
        reason: "http",
        status: res.status,
        ...(retryAfter >= 1 && retryAfter <= 3_600 ? { retryAfterSeconds: retryAfter } : {}),
      };
    }

    let json: unknown;
    try {
      json = await res.json();
    } catch {
      return { ok: false, reason: controller.signal.aborted ? "timeout" : "invalid" };
    }

    const value = parseRevokePreview(json);
    if (value === null) return { ok: false, reason: "invalid" };

    return { ok: true, value };
  } catch {
    return { ok: false, reason: controller.signal.aborted ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}

export function parseRevokePlanChanged(json: unknown): RevokePlanChangedPayload | null {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
  const rec = json as Record<string, unknown>;
  if (rec.status !== "plan_changed") return null;
  if (
    !isNonNegativeInt(rec.reportsCount) ||
    !isNonNegativeInt(rec.reviewsCount) ||
    !isNonNegativeInt(rec.changesUndone) ||
    !isNonNegativeInt(rec.changesManual) ||
    !isNonNegativeInt(rec.changesQuarantined)
  ) {
    return null;
  }
  const manualQuestions = parseManualQuestions(rec.manualQuestions);
  if (manualQuestions === null) return null;
  return {
    status: "plan_changed",
    reportsCount: rec.reportsCount,
    reviewsCount: rec.reviewsCount,
    changesUndone: rec.changesUndone,
    changesManual: rec.changesManual,
    changesQuarantined: rec.changesQuarantined,
    manualQuestions,
  };
}

/**
 * `expected` is what the confirmation showed. The server refuses with 409 (and
 * writes nothing) when the plan is no longer that; the 409 body carries the new
 * counts and comes back as a successful `plan_changed` result, so the page can
 * reopen the confirmation without another request (which a spent quota could
 * refuse).
 */
export async function submitRevoke(
  memberId: string,
  expected: RevokeCounts,
  { fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS }: RequestOptions = {},
): Promise<RequestResult<RevokeSubmitPayload>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(revokeEndpointUrl(memberId), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expected }),
      signal: controller.signal,
    });

    if (!res.ok && res.status !== 409) {
      const header = res.status === 429 ? (res.headers.get("Retry-After") ?? "") : "";
      const retryAfter = /^\d{1,4}$/.test(header) ? Number(header) : 0;
      return {
        ok: false,
        reason: "http",
        status: res.status,
        ...(retryAfter >= 1 && retryAfter <= 3_600 ? { retryAfterSeconds: retryAfter } : {}),
      };
    }

    let json: unknown;
    try {
      json = await res.json();
    } catch {
      return { ok: false, reason: controller.signal.aborted ? "timeout" : "invalid" };
    }

    if (res.status === 409) {
      const changed = parseRevokePlanChanged(json);
      return changed === null
        ? { ok: false, reason: "http", status: 409 }
        : { ok: true, value: changed };
    }

    const value = parseRevokeExecute(json);
    if (value === null) return { ok: false, reason: "invalid" };
    return { ok: true, value };
  } catch {
    return { ok: false, reason: controller.signal.aborted ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}
