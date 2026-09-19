// Touches the database: refuses to run against a non-local target or with NODE_ENV=production.
// Must come before the first import that reaches the database (see tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  cleanupFixtures,
  createQuestion,
  createWrongAnswer,
  warmPool,
} from "../tests/support/db-fixtures";
import { findRawForms, pickRawForms } from "./raw-answer-forms";

beforeAll(warmPool);
afterEach(cleanupFixtures);

describe("pickRawForms", () => {
  it("maps a normalized answer to how players spelled it", () => {
    const forms = pickRawForms([{ answer: "Çekiç", count: 1 }]);

    expect(forms.get("cekic")).toBe("Çekiç");
  });

  it("picks the most typed spelling among those that normalize alike", () => {
    const forms = pickRawForms([
      { answer: "cekic", count: 2 },
      { answer: "Çekiç", count: 5 },
      { answer: "ÇEKİÇ", count: 1 },
    ]);

    expect(forms.get("cekic")).toBe("Çekiç");
  });

  it("breaks a tie by sort order, whatever order the rows arrive in", () => {
    const rows = [
      { answer: "cekic", count: 3 },
      { answer: "Çekiç", count: 3 },
    ];

    expect(pickRawForms(rows).get("cekic")).toBe(pickRawForms([...rows].reverse()).get("cekic"));
  });

  it("keeps different answers apart", () => {
    const forms = pickRawForms([
      { answer: "Çekiç", count: 1 },
      { answer: "Kürek", count: 1 },
    ]);

    expect(forms.get("cekic")).toBe("Çekiç");
    expect(forms.get("kurek")).toBe("Kürek");
    expect(forms.size).toBe(2);
  });

  it("skips answers that normalize to nothing", () => {
    expect(pickRawForms([{ answer: "???", count: 4 }]).size).toBe(0);
  });

  it("returns an empty map for no answers", () => {
    expect(pickRawForms([]).size).toBe(0);
  });
});

describe("findRawForms", () => {
  it("finds the raw spelling players typed for a question's wrong answers", async () => {
    const q = await createQuestion("z");
    await createWrongAnswer(q, "z", "Çekiç");
    await createWrongAnswer(q, "z", "Çekiç");
    await createWrongAnswer(q, "z", "cekic");

    const forms = await findRawForms(q);

    expect(forms.get("cekic")).toBe("Çekiç");
  });

  it("returns an empty map when nobody answered wrong", async () => {
    const q = await createQuestion("z");

    expect((await findRawForms(q)).size).toBe(0);
  });

  it("does not mix in another question's answers", async () => {
    const q1 = await createQuestion("z");
    const q2 = await createQuestion("y");
    await createWrongAnswer(q2, "y", "Kürek");

    expect((await findRawForms(q1)).size).toBe(0);
    expect((await findRawForms(q2)).get("kurek")).toBe("Kürek");
  });
});
