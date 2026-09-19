// Imports auth.ts (mocked below), which reaches the database module: the guard must come first
// (see tests/db-test-guard.test.ts).
import "../../tests/support/require-local-database";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../auth", () => ({ auth: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));
// The queue is read only after the role check; the mock lets the tests see
// whether it was.
vi.mock("../../lib/moderation-queue", () => ({ getPendingQueue: vi.fn(async () => []) }));

import { auth } from "../../auth";
import { getPendingQueue } from "../../lib/moderation-queue";
import { textOf } from "../../tests/support/element-tree";
import { NoAccess } from "./no-access";
import ModerasyonPage from "./page";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;
const queueMock = vi.mocked(getPendingQueue);

const signedInAs = (role: string) => authMock.mockResolvedValue({ user: { id: "u1", role } });

const render = (query: { tur?: string | string[] } = {}) =>
  ModerasyonPage({ searchParams: Promise.resolve(query) });

beforeEach(() => {
  authMock.mockReset();
  queueMock.mockClear();
});

describe("/moderasyon page", () => {
  it("rejects the user role with the no-access screen and reads no queue data", async () => {
    signedInAs("user");

    const page = await render();

    expect(page.type).toBe(NoAccess);
    expect(textOf(page)).not.toContain("Moderasyon");
    expect(queueMock).not.toHaveBeenCalled();
  });

  it("sends a visitor who is not signed in to /giris and reads no queue data", async () => {
    authMock.mockResolvedValue(null);

    await expect(render()).rejects.toThrow("NEXT_REDIRECT:/giris");
    expect(queueMock).not.toHaveBeenCalled();
  });

  it("renders the panel and loads the queue for a moderator", async () => {
    signedInAs("moderator");

    const page = await render();

    expect(page.type).not.toBe(NoAccess);
    expect(textOf(page)).toContain("Moderasyon");
    expect(queueMock).toHaveBeenCalledTimes(1);
  });

  it("renders the panel and loads the queue for an admin", async () => {
    signedInAs("admin");

    const page = await render();

    expect(page.type).not.toBe(NoAccess);
    expect(textOf(page)).toContain("Moderasyon");
    expect(queueMock).toHaveBeenCalledTimes(1);
  });

  it("filters the queue by the ?tur= report type", async () => {
    signedInAs("moderator");

    await render({ tur: "bad_clue" });

    expect(queueMock).toHaveBeenCalledWith({ type: "bad_clue" });
  });

  it("ignores a ?tur= value that is not a report type", async () => {
    signedInAs("moderator");

    await render({ tur: "nonsense" });

    expect(queueMock).toHaveBeenCalledWith({ type: undefined });
  });
});
