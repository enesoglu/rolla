// DB'ye dokunuyor: hedef yerel değilse ya da NODE_ENV=production ise çalışmayı
// reddeder. DB'ye dokunan ilk import'tan ÖNCE gelmek zorunda (bkz. tests/db-test-guard.test.ts).
import "../tests/support/require-local-database";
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
