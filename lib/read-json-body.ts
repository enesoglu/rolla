/**
 * Single entry point for reading JSON request bodies and enforcing body limits.
 * Rules run in the same order across every endpoint (after 401/403/429):
 *  1. Size: bodies over 10 KB are rejected (413) before parsing by counting
 *     streamed bytes directly (never trusting Content-Length).
 *  2. Shape: unreadable streams or invalid UTF-8 (`fatal: true`) return 400.
 *     Valid JSON that is not a plain object (`null`, `7`, `[]`, `"x"`) also
 *     returns 400.
 *  3. Field bounds: body IDs go through `parseBodyId` (positive 32-bit Postgres
 *     `integer`).
 *
 * Empty bodies resolve to `{}` so bodyless requests keep their default behavior.
 */
import { NextResponse } from "next/server";

import { MAX_ROW_ID } from "./moderation-types";

/** Maximum request body size: 10 KB. Anything larger returns 413 without truncation. */
export const MAX_BODY_BYTES = 10 * 1024;

export type ReadJsonBodyResult =
  | { ok: true; body: Record<string, unknown> }
  /** Return directly from the route: 413 (too large) or 400 (malformed). */
  | { ok: false; response: NextResponse };

type CappedText = { ok: true; text: string } | { tooLarge: true } | { unreadable: true };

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
        // Request cancellation without awaiting it so a slow stream cannot delay the 413.
        reader.cancel().catch(() => {});
        return { tooLarge: true };
      }
      chunks.push(value);
    }
  } catch {
    return { unreadable: true };
  }

  // Decode after joining chunks so multi-byte characters split across chunks stay intact,
  // and reject invalid UTF-8 bytes with `fatal: true`.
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
    return {
      ok: false,
      response: NextResponse.json({ error: "Request body too large" }, { status: 413 }),
    };
  }
  if ("unreadable" in raw) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Could not read request body" }, { status: 400 }),
    };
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
      response: NextResponse.json({ error: "Request body is not valid JSON" }, { status: 400 }),
    };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Request body must be a JSON object" }, { status: 400 }),
    };
  }

  return { ok: true, body: parsed as Record<string, unknown> };
}

/**
 * Row ID from a request body: positive integer within Postgres `integer` range
 * (`MAX_ROW_ID` in lib/moderation-types.ts, shared with `parseRowId`).
 */
export function parseBodyId(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_ROW_ID
    ? value
    : null;
}
