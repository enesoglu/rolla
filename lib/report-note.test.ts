import { describe, expect, it } from "vitest";

import { NOTE_MAX_LENGTH, parseReportNote } from "./report-note";

describe("parseReportNote", () => {
  it("accepts a note and returns it trimmed", () => {
    expect(parseReportNote("  the clue is unclear \n")).toEqual({ ok: true, note: "the clue is unclear" });
  });

  it("treats no note as no note", () => {
    expect(parseReportNote(undefined)).toEqual({ ok: true, note: null });
    expect(parseReportNote(null)).toEqual({ ok: true, note: null });
  });

  it("treats an empty or whitespace-only note as no note", () => {
    expect(parseReportNote("")).toEqual({ ok: true, note: null });
    expect(parseReportNote("  \n\t ")).toEqual({ ok: true, note: null });
  });

  it("accepts a note of exactly the limit and rejects one character more", () => {
    expect(parseReportNote("a".repeat(NOTE_MAX_LENGTH))).toEqual({
      ok: true,
      note: "a".repeat(NOTE_MAX_LENGTH),
    });
    expect(parseReportNote("a".repeat(NOTE_MAX_LENGTH + 1))).toEqual({
      ok: false,
      error: "note too long",
    });
  });

  it("measures the limit after trimming, so padding does not count against the player", () => {
    const padded = ` ${"a".repeat(NOTE_MAX_LENGTH)} `;

    expect(parseReportNote(padded)).toEqual({ ok: true, note: "a".repeat(NOTE_MAX_LENGTH) });
  });

  it("rejects a too-long note instead of cutting it down", () => {
    const result = parseReportNote("a".repeat(NOTE_MAX_LENGTH + 100));

    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("note");
  });

  it("counts characters, not UTF-16 units: 500 emoji fit, 501 do not", () => {
    const emoji = "😀";
    expect(emoji.length).toBe(2);

    expect(parseReportNote(emoji.repeat(NOTE_MAX_LENGTH))).toEqual({
      ok: true,
      note: emoji.repeat(NOTE_MAX_LENGTH),
    });
    expect(parseReportNote(emoji.repeat(NOTE_MAX_LENGTH + 1))).toEqual({
      ok: false,
      error: "note too long",
    });
  });

  it("counts a Turkish note by characters too", () => {
    const turkish = "çğıöşü".repeat(Math.floor(NOTE_MAX_LENGTH / 6));

    expect(parseReportNote(turkish).ok).toBe(true);
  });

  it("rejects anything that is not a string", () => {
    for (const bad of [5, true, {}, [], ["a"], () => "a"]) {
      expect(parseReportNote(bad), JSON.stringify(bad)).toEqual({
        ok: false,
        error: "note must be a string",
      });
    }
  });
});
