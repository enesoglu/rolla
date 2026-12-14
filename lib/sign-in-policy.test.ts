import { afterEach, describe, expect, it } from "vitest";

import { canSignIn } from "./sign-in-policy";

const saved = process.env.AUTH_ALLOWED_EMAILS;
afterEach(() => {
  if (saved === undefined) delete process.env.AUTH_ALLOWED_EMAILS;
  else process.env.AUTH_ALLOWED_EMAILS = saved;
});

describe("canSignIn", () => {
  it("admits any Google account that has an e-mail address", () => {
    delete process.env.AUTH_ALLOWED_EMAILS;
    expect(canSignIn({ email: "someone@gmail.com" })).toBe(true);
  });

  it("no longer reads the old invite list", () => {
    process.env.AUTH_ALLOWED_EMAILS = "only-me@example.com";
    expect(canSignIn({ email: "someone@gmail.com" })).toBe(true);
  });

  it("refuses an account without an e-mail address", () => {
    expect(canSignIn({ email: null })).toBe(false);
    expect(canSignIn({})).toBe(false);
  });
});
