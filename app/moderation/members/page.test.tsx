// Imports auth.ts and lib/members.ts (mocked below), which reach the database module:
// the guard must come first (see tests/db-test-guard.test.ts).
import "../../../tests/support/require-local-database";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../auth", () => ({ auth: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));
vi.mock("../../../lib/members", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/members")>();
  return {
    ...actual,
    listMembers: vi.fn(async () => ({
      rows: [],
      filter: "low_accuracy",
      page: 1,
      pageSize: 50,
      totalCount: 0,
      totalPages: 1,
      counts: { lowAccuracy: 0, all: 0 },
    })),
  };
});

vi.mock("../../../lib/revoke-contributions", () => ({
  listManualLookQuestions: vi.fn(async (_db: unknown, memberId: string) => ({
    changesManual: memberId === "revoked-1" ? 1 : 0,
    manualQuestions:
      memberId === "revoked-1" ? [{ questionId: 9, locale: "tr" as const, letter: "a", clue: "bir ipucu" }] : [],
  })),
}));

import { auth } from "../../../auth";
import { listMembers } from "../../../lib/members";
import { MEMBER_LIST_THRESHOLDS } from "../../../lib/moderation-thresholds";
import { NoAccess } from "../no-access";
import { MembersClient } from "./members-client";
import MembersAdminPage from "./page";

const authMock = vi.mocked(auth) as unknown as ReturnType<typeof vi.fn>;
const listMock = vi.mocked(listMembers);

const signedInAs = (role: string) => authMock.mockResolvedValue({ user: { id: "u1", role } });

const render = (query: { filter?: string | string[]; page?: string | string[] } = {}) =>
  MembersAdminPage({ searchParams: Promise.resolve(query) });

beforeEach(() => {
  authMock.mockReset();
  listMock.mockClear();
});

describe("/moderation/members page — admin-only server gate", () => {
  it("redirects a visitor who is not signed in to /login without reading members", async () => {
    authMock.mockResolvedValue(null);

    await expect(render()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(listMock).not.toHaveBeenCalled();
  });

  it.each(["user", "moderator"] as const)(
    "denies %s with the no-access screen without querying members",
    async (role) => {
      signedInAs(role);

      const page = await render();

      expect(page.type).toBe(NoAccess);
      expect(listMock).not.toHaveBeenCalled();
    },
  );

  it("loads the default low_accuracy page 1 list for an admin", async () => {
    signedInAs("admin");

    const page = await render();

    expect(page.type).toBe(MembersClient);
    expect(listMock).toHaveBeenCalledTimes(1);
    expect(listMock).toHaveBeenCalledWith({
      filter: "low_accuracy",
      page: 1,
      thresholds: MEMBER_LIST_THRESHOLDS,
    });
  });

  it("passes ?filter=all and ?page=2 to listMembers for an admin", async () => {
    signedInAs("admin");

    await render({ filter: "all", page: "2" });

    expect(listMock).toHaveBeenCalledWith({
      filter: "all",
      page: 2,
      thresholds: MEMBER_LIST_THRESHOLDS,
    });
  });

  it("reads the manual-look questions of revoked members from the database for their rows", async () => {
    signedInAs("admin");
    listMock.mockResolvedValueOnce({
      rows: [
        {
          userId: "revoked-1",
          displayName: "A",
          role: "user",
          reportsAccurate: 0,
          reportsResolved: 10,
          trustScore: 0.2,
          reviewCount: 0,
          contributionsRevokedAt: new Date("2026-12-01T00:00:00Z"),
        },
        {
          userId: "active-1",
          displayName: "B",
          role: "user",
          reportsAccurate: 0,
          reportsResolved: 10,
          trustScore: 0.2,
          reviewCount: 0,
          contributionsRevokedAt: null,
        },
      ],
      filter: "all",
      page: 1,
      pageSize: 50,
      totalCount: 2,
      totalPages: 1,
      counts: { lowAccuracy: 2, all: 2 },
    });

    const page = await render({ filter: "all" });

    expect(page.props.manualByMember).toEqual({
      "revoked-1": [{ questionId: 9, locale: "tr" as const, letter: "a", clue: "bir ipucu" }],
    });
  });
});
