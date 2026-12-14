import { describe, expect, it } from "vitest";

// The live site_settings row belongs to the local app; endpoint tests must not
// depend on whatever mode a developer left it in. The setup file pins the mode.
describe("test runs", () => {
  it("pin the site mode to login through the env override", () => {
    expect(process.env.ROLLA_SITE_MODE).toBe("login");
  });
});
