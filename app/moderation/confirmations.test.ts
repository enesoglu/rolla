import { describe, expect, it } from "vitest";

import { addAnswerConfirmation, pullConfirmation } from "./confirmations";

const base = { locale: "tr", letter: "i", clue: "Soğuk mevsim", target: "quarantined", closeCount: 3 } as const;

describe("pullConfirmation", () => {
  it("names the question: its letter (Turkish uppercase) and its clue", () => {
    const text = pullConfirmation(base);

    expect(text).toContain("“İ — Soğuk mevsim”");
  });

  it("names the status the question is pulled to", () => {
    expect(pullConfirmation({ ...base, target: "quarantined" })).toContain("“Karantinada” durumuna");
    expect(pullConfirmation({ ...base, target: "retired" })).toContain("“Emekli” durumuna");
  });

  it("says how many pending reports will close, as a number", () => {
    expect(pullConfirmation({ ...base, closeCount: 3 })).toContain("3 bekleyen şikâyet kapanacak");
    expect(pullConfirmation({ ...base, closeCount: 1 })).toContain("1 bekleyen şikâyet kapanacak");
  });

  it("gives a different text for a different count: 3 and 1 are different decisions", () => {
    expect(pullConfirmation({ ...base, closeCount: 3 })).not.toBe(pullConfirmation({ ...base, closeCount: 1 }));
  });

  it("says it cannot be undone for now", () => {
    expect(pullConfirmation(base)).toContain("geri alınamaz");
  });

  it("says nothing about credit or accuracy: that is bookkeeping, not part of the decision", () => {
    expect(pullConfirmation(base)).not.toMatch(/isabet|kredi|güven/i);
  });
});

describe("addAnswerConfirmation", () => {
  it("says exactly what is written and that the report is resolved", () => {
    const text = addAnswerConfirmation();

    expect(text).toContain("Kabul edilen cevaplar listesine tam olarak şu metin yazılacak");
    expect(text).toContain("şikâyet sonuçlanacak");
  });

  it("says it cannot be undone for now", () => {
    expect(addAnswerConfirmation()).toContain("geri alınamaz");
  });

  it("does not put the answer itself in the sentence: the panel shows it on its own", () => {
    expect(addAnswerConfirmation()).not.toContain("“");
  });
});
