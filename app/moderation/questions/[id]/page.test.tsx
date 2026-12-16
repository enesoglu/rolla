// Imports auth.ts (mocked below), which reaches the database module: the guard must come first
// (see tests/db-test-guard.test.ts).
import "../../../../tests/support/require-local-database";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../auth", () => ({ auth: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));
// The detail is read only after the role check; the mock lets the tests see whether it was.
vi.mock("../../../../lib/moderation-question", () => ({ getQuestionDetail: vi.fn() }));

import { auth } from "../../../../auth";
import { getQuestionDetail, type QuestionDetail } from "../../../../lib/moderation-question";
import { findAll, textOf } from "../../../../tests/support/element-tree";
import { NoAccess } from "../../no-access";
import QuestionDetailPage from "./page";
import { QuestionDetailView } from "./question-detail";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;
const detailMock = vi.mocked(getQuestionDetail);

const signedInAs = (role: string) => authMock.mockResolvedValue({ user: { id: "u1", role } });
const render = (id: string) => QuestionDetailPage({ params: Promise.resolve({ id }) });

const someDetail = { question: { id: 5 } } as unknown as QuestionDetail;

beforeEach(() => {
  authMock.mockReset();
  detailMock.mockReset();
});

describe("/moderation/questions/[id] page", () => {
  it("rejects the user role with the no-access screen and reads no question data", async () => {
    signedInAs("user");

    const page = await render("5");

    expect(page.type).toBe(NoAccess);
    expect(detailMock).not.toHaveBeenCalled();
  });

  it("sends a visitor who is not signed in to /login and reads no question data", async () => {
    authMock.mockResolvedValue(null);

    await expect(render("5")).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(detailMock).not.toHaveBeenCalled();
  });

  it("loads the question for a moderator and an admin", async () => {
    detailMock.mockResolvedValue(someDetail);

    for (const role of ["moderator", "admin"]) {
      signedInAs(role);
      const page = await render("5");

      expect(page.type).not.toBe(NoAccess);
      expect(findAll(page, (el) => el.type === QuestionDetailView)).toHaveLength(1);
      expect(textOf(page)).toContain("Şikâyetler");
      expect(textOf(page)).toContain("Oyuna dön");
      if (role === "admin") {
        expect(textOf(page)).toContain("Üyeler");
      } else {
        expect(textOf(page)).not.toContain("Üyeler");
      }
    }
    expect(detailMock).toHaveBeenCalledWith(5);
    expect(detailMock).toHaveBeenCalledTimes(2);
  });

  it("answers not-found for an id that is not a row id, without querying", async () => {
    signedInAs("moderator");

    for (const bad of ["abc", "0", "-3", "1.5", "99999999999"]) {
      await expect(render(bad), bad).rejects.toThrow("NEXT_NOT_FOUND");
    }
    expect(detailMock).not.toHaveBeenCalled();
  });

  it("answers not-found for a question that does not exist", async () => {
    signedInAs("moderator");
    detailMock.mockResolvedValue(null);

    await expect(render("777")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(detailMock).toHaveBeenCalledWith(777);
  });
});
