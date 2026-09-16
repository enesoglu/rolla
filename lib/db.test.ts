import { describe, expect, it } from "vitest";

import { createDb, db } from "./db";

describe("lib/db", () => {
  it("DATABASE_URL tanımlıyken db nesnesi döner", () => {
    expect(db).toBeDefined();
  });

  it("DATABASE_URL eksikse anlamlı bir hata fırlatır", () => {
    expect(() => createDb(undefined)).toThrow("DATABASE_URL");
  });
});
