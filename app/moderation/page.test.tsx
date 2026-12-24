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
// The queue and the triage list are read only after the role check; the mocks let the tests see
// whether they were.
vi.mock("../../lib/moderation-queue", () => ({ getPendingQueue: vi.fn(async () => []) }));
vi.mock("../../lib/moderation-triage", () => ({ getSuspiciousQuestions: vi.fn(async () => []) }));

import { auth } from "../../auth";
import { getPendingQueue } from "../../lib/moderation-queue";
import { getSuspiciousQuestions } from "../../lib/moderation-triage";
import { findAll, textOf } from "../../tests/support/element-tree";
import { NoAccess } from "./no-access";
import ModerationPage from "./page";
import { QueueSection } from "./queue-section";
import { TriageSection } from "./triage-section";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;
const queueMock = vi.mocked(getPendingQueue);
const triageMock = vi.mocked(getSuspiciousQuestions);

const signedInAs = (role: string) => authMock.mockResolvedValue({ user: { id: "u1", role } });

const render = (query: { type?: string | string[] } = {}) =>
  ModerationPage({ searchParams: Promise.resolve(query) });

beforeEach(() => {
  authMock.mockReset();
  queueMock.mockClear();
  triageMock.mockClear();
});

describe("/moderation page", () => {
  it("rejects the user role with the no-access screen and reads no queue or triage data", async () => {
    signedInAs("user");

    const page = await render();

    expect(page.type).toBe(NoAccess);
    expect(textOf(page)).not.toContain("Moderasyon");
    expect(queueMock).not.toHaveBeenCalled();
    expect(triageMock).not.toHaveBeenCalled();
  });

  it("sends a visitor who is not signed in to /login and reads no queue or triage data", async () => {
    authMock.mockResolvedValue(null);

    await expect(render()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(queueMock).not.toHaveBeenCalled();
    expect(triageMock).not.toHaveBeenCalled();
  });

  it("renders the panel and loads the queue and the suspicious questions for a moderator", async () => {
    signedInAs("moderator");

    const page = await render();

    expect(page.type).not.toBe(NoAccess);
    expect(findAll(page, (el) => el.type === QueueSection)).toHaveLength(1);
    expect(findAll(page, (el) => el.type === TriageSection)).toHaveLength(1);
    expect(textOf(page)).toContain("Şikâyetler");
    expect(textOf(page)).toContain("Oyuna dön");
    expect(textOf(page)).not.toContain("Üyeler");
    expect(queueMock).toHaveBeenCalledTimes(1);
    expect(triageMock).toHaveBeenCalledTimes(1);
  });

  it("renders the panel and loads the queue and the suspicious questions for an admin", async () => {
    signedInAs("admin");

    const page = await render();

    expect(page.type).not.toBe(NoAccess);
    expect(findAll(page, (el) => el.type === QueueSection)).toHaveLength(1);
    expect(findAll(page, (el) => el.type === TriageSection)).toHaveLength(1);
    expect(textOf(page)).toContain("Şikâyetler");
    expect(textOf(page)).toContain("Üyeler");
    expect(textOf(page)).toContain("Oyuna dön");
    expect(queueMock).toHaveBeenCalledTimes(1);
    expect(triageMock).toHaveBeenCalledTimes(1);
  });

  it("filters the queue by the ?type= report type", async () => {
    signedInAs("moderator");

    await render({ type: "bad_clue" });

    expect(queueMock).toHaveBeenCalledWith({ type: "bad_clue" });
  });

  it("ignores a ?type= value that is not a report type", async () => {
    signedInAs("moderator");

    await render({ type: "nonsense" });

    expect(queueMock).toHaveBeenCalledWith({ type: undefined });
  });
});
