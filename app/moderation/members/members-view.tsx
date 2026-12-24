import { Fragment } from "react";
import Link from "next/link";

import type { ManualLookQuestion } from "../../../lib/revoke-contributions";
import type { MemberFilter, MemberListResult, MemberRow } from "../../../lib/members";
import type { MemberListThresholds } from "../../../lib/moderation-thresholds";
import { TOUCH_TARGET_CLASS } from "../../play/touch-target";
import { DANGER_SOLID_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from "../../ui-classes";
import { formatLetter } from "../labels";
import {
  describeRevokeOutcome,
  formatMemberAccuracy,
  formatReviewCount,
  formatTrustScore,
  MANUAL_LOOK_TITLE,
  REVOKE_COUNTS_CHANGED_TEXT,
  REVOKE_PROGRESS_TEXT,
  revokeCancelName,
  revokeConfirmationHeading,
  revokeConfirmationName,
  revokeConfirmationSummary,
  revokeTriggerName,
} from "./members-copy";
import { ModerationHeader } from "../moderation-nav";
import type { MembersWiring } from "./members-wiring";
import type { RevokeFlow, RevokeFlowState } from "./revoke-flow";

type Flow = Pick<RevokeFlow, "ask" | "confirm" | "cancel">;

export type MembersViewProps = {
  list: MemberListResult;
  thresholds: Readonly<MemberListThresholds>;
  state: RevokeFlowState;
  flow: Flow;
  /** Callback refs from the wiring, so focus can be moved to the right element. */
  focusRef?: MembersWiring["ref"];
  /** Questions left for a manual look, per revoked member id, read from the database. */
  manualByMember?: Readonly<Record<string, readonly ManualLookQuestion[]>>;
};

function filterHref(filter: MemberFilter, page = 1): string {
  const params = new URLSearchParams();
  if (filter === "all") params.set("filter", "all");
  if (page > 1) params.set("page", String(page));
  const qs = params.toString();
  return qs ? `/moderation/members?${qs}` : "/moderation/members";
}

function roleNote(role: MemberRow["role"]): string | null {
  if (role === "admin") return "yönetici";
  if (role === "moderator") return "moderatör";
  return null;
}

/**
 * Admin members screen: table on desktop, stacked rows on phones, inline
 * confirmation under the active row, and revocation summary with links to any
 * questions left for a manual look. Hook-free so tests walk its React element
 * tree directly without a DOM.
 */
export function MembersView({
  list,
  thresholds,
  state,
  flow,
  focusRef,
  manualByMember = {},
}: MembersViewProps) {
  const { rows, filter, page, totalPages, counts } = list;
  const minAccPercent = Math.round(thresholds.lowAccuracyRate * 100);

  return (
    <div className="flex min-h-dvh flex-col bg-paper text-ink">
      {ModerationHeader({ active: "members", isAdmin: true })}

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col items-start gap-7 px-5 pb-16 pt-2 sm:px-8 lg:gap-8 lg:px-16 lg:pt-4">
        <header className="flex w-full flex-col items-start gap-4">
          <h1 className="text-[44px] font-extrabold leading-[1.04] tracking-[-0.03em] text-ink sm:text-[56px] lg:text-[72px]">
            Üyeler
          </h1>

          <nav
            aria-label="Üye filtresi"
            className="flex flex-wrap items-center gap-x-7 gap-y-1"
          >
            <Link
              href={filterHref("low_accuracy")}
              aria-current={filter === "low_accuracy" ? "page" : undefined}
              className={`${TOUCH_TARGET_CLASS} inline-flex items-center gap-2 text-[15px] transition-colors lg:text-[16px] ${
                filter === "low_accuracy"
                  ? "font-bold text-ink"
                  : "font-medium text-quiet hover:text-ink"
              }`}
            >
              {filter === "low_accuracy" ? (
                <span
                  aria-hidden="true"
                  className="inline-block h-2 w-2 shrink-0 rounded-full bg-accent-text"
                />
              ) : null}
              <span>Düşük isabet ({counts.lowAccuracy})</span>
            </Link>

            <Link
              href={filterHref("all")}
              aria-current={filter === "all" ? "page" : undefined}
              className={`${TOUCH_TARGET_CLASS} inline-flex items-center gap-2 text-[15px] transition-colors lg:text-[16px] ${
                filter === "all"
                  ? "font-bold text-ink"
                  : "font-medium text-quiet hover:text-ink"
              }`}
            >
              {filter === "all" ? (
                <span
                  aria-hidden="true"
                  className="inline-block h-2 w-2 shrink-0 rounded-full bg-accent-text"
                />
              ) : null}
              <span>Herkes ({counts.all})</span>
            </Link>
          </nav>

          <p className="max-w-text text-[15px] text-quiet">
            {filter === "low_accuracy"
              ? `En az ${thresholds.minResolvedReports} bildirimi sonuçlanmış ve isabeti %${minAccPercent}'ın altında olan üyeler.`
              : `Tüm üyeler (sayfa başına ${thresholds.pageSize} üye).`}
          </p>
        </header>

        {rows.length === 0 ? (
          <p className="w-full border-t border-line py-6 text-[15px] text-quiet">
            {filter === "low_accuracy" ? "Düşük isabetli üye yok." : "Gösterilecek üye yok."}
          </p>
        ) : (
          <table className="block w-full border-collapse text-left text-[15px] md:table">
            <thead className="hidden md:table-header-group">
              <tr className="border-t border-line text-[14px] text-quiet">
                <th scope="col" className="py-3.5 pr-4 font-medium">
                  Üye
                </th>
                <th scope="col" className="py-3.5 pr-4 font-medium">
                  İsabet
                </th>
                <th scope="col" className="py-3.5 pr-4 font-medium">
                  Güven puanı
                </th>
                <th scope="col" className="py-3.5 pr-4 font-medium">
                  İnceleme
                </th>
                <th scope="col" className="py-3.5 text-right font-medium">
                  Katkı durumu
                </th>
              </tr>
            </thead>

            <tbody className="block border-b border-line md:table-row-group">
              {rows.map((member) =>
                renderMemberRows(member, state, flow, focusRef, manualByMember[member.userId] ?? []),
              )}
            </tbody>
          </table>
        )}

        {totalPages > 1 || page > 1 ? (
          <nav
            aria-label="Sayfalar"
            className="flex w-full flex-wrap items-center gap-5 pt-2 text-[15px]"
          >
            {page > 1 ? (
              <Link
                href={filterHref(filter, page - 1)}
                className={`${TOUCH_TARGET_CLASS} inline-flex items-center font-bold text-accent-text hover:underline`}
              >
                Önceki sayfa
              </Link>
            ) : null}

            <span className="tabular-nums text-quiet">
              Sayfa {page} / {totalPages}
            </span>

            {page < totalPages ? (
              <Link
                href={filterHref(filter, page + 1)}
                className={`${TOUCH_TARGET_CLASS} inline-flex items-center font-bold text-accent-text hover:underline`}
              >
                Sonraki sayfa
              </Link>
            ) : null}
          </nav>
        ) : null}
      </main>
    </div>
  );
}

function renderMemberRows(
  member: MemberRow,
  state: RevokeFlowState,
  flow: Flow,
  focusRef: MembersWiring["ref"] | undefined,
  persistedManual: readonly ManualLookQuestion[],
) {
  const isLoadingRow = state.loadingMemberId === member.userId;
  const confirming =
    state.confirming?.memberId === member.userId ? state.confirming : null;
  const outcome =
    state.lastOutcome?.memberId === member.userId ? state.lastOutcome : null;
  const isRevoked =
    member.contributionsRevokedAt !== null || Boolean(outcome?.result.ok);
  const badge = roleNote(member.role);
  const isSubmittingRow = state.submittingMemberId === member.userId;
  // After a reload or a refresh the outcome is gone; the list is read from the database.
  const showPersistedManual = isRevoked && outcome === null && persistedManual.length > 0;
  const hasUnderRow =
    isLoadingRow ||
    isSubmittingRow ||
    confirming !== null ||
    outcome !== null ||
    showPersistedManual;

  return (
    <Fragment key={member.userId}>
      <tr className="flex flex-col gap-1 border-t border-line py-4 md:table-row">
        <td className="block md:table-cell md:py-4 md:pr-4 md:align-middle">
          <strong className="font-bold text-ink">{member.displayName}</strong>
          {badge ? <span className="ml-1.5 text-[14px] text-quiet">({badge})</span> : null}
        </td>

        <td className="block tabular-nums text-ink md:table-cell md:py-4 md:pr-4 md:align-middle">
          <span className="text-quiet md:hidden">İsabet: </span>
          {formatMemberAccuracy(member.reportsAccurate, member.reportsResolved)}
        </td>

        <td className="block tabular-nums text-ink md:table-cell md:py-4 md:pr-4 md:align-middle">
          <span className="text-quiet md:hidden">Güven puanı: </span>
          {formatTrustScore(member.trustScore)}
        </td>

        <td className="block tabular-nums text-ink md:table-cell md:py-4 md:pr-4 md:align-middle">
          <span className="text-quiet md:hidden">İnceleme: </span>
          {formatReviewCount(member.reviewCount)}
        </td>

        <td className="block md:table-cell md:py-4 md:text-right md:align-middle">
          {isRevoked ? (
            <span className="text-quiet">Katkıları geri alındı</span>
          ) : member.role === "admin" ? (
            <span className="text-quiet">—</span>
          ) : confirming ? null : (
            <button
              type="button"
              ref={focusRef?.(member.userId, "trigger")}
              aria-label={revokeTriggerName(member.displayName)}
              aria-disabled={state.busy}
              onClick={() => {
                if (state.busy) return;
                void flow.ask(member.userId, member.displayName);
              }}
              className={`${TOUCH_TARGET_CLASS} inline-flex cursor-pointer items-center font-bold text-error hover:underline aria-disabled:opacity-40`}
            >
              Katkılarını geri al
            </button>
          )}
        </td>
      </tr>

      {hasUnderRow ? (
        <tr className="block md:table-row">
          <td colSpan={5} className="block pb-5 md:table-cell">
            {isLoadingRow ? (
              <p role="status" className="text-[14px] text-quiet">
                Değişiklikler sayılıyor…
              </p>
            ) : null}

            {isSubmittingRow ? (
              <p
                role="status"
                tabIndex={-1}
                ref={focusRef?.(member.userId, "progress")}
                className="text-[14px] text-quiet"
              >
                {REVOKE_PROGRESS_TEXT}
              </p>
            ) : null}

            {confirming ? (
              <div
                role="group"
                aria-label={revokeConfirmationName(confirming.displayName)}
                className="flex flex-col gap-3 rounded-control border-2 border-error bg-paper p-5 text-[15px]"
              >
                <h2
                  tabIndex={-1}
                  ref={focusRef?.(member.userId, "confirmation")}
                  className="font-bold text-ink"
                >
                  {revokeConfirmationHeading(confirming.displayName)}
                </h2>

                {confirming.countsChanged ? (
                  <p role="status" className="font-bold text-error">
                    {REVOKE_COUNTS_CHANGED_TEXT}
                  </p>
                ) : null}

                <p className="leading-[1.45] text-ink">
                  {revokeConfirmationSummary(confirming.preview)}
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    aria-disabled={state.busy}
                    onClick={() => {
                      if (state.busy) return;
                      void flow.confirm();
                    }}
                    className={`${DANGER_SOLID_BUTTON_CLASS} h-12 text-[15px]`}
                  >
                    Katkılarını geri al
                  </button>

                  <button
                    type="button"
                    aria-label={revokeCancelName(confirming.displayName)}
                    aria-disabled={state.busy}
                    onClick={() => {
                      if (state.busy) return;
                      flow.cancel();
                    }}
                    className={`${SECONDARY_BUTTON_CLASS} h-12 text-[15px]`}
                  >
                    Vazgeç
                  </button>
                </div>
              </div>
            ) : null}

            {outcome ? renderOutcomeBlock(outcome, focusRef) : null}

            {showPersistedManual ? renderManualList(persistedManual) : null}
          </td>
        </tr>
      ) : null}
    </Fragment>
  );
}

function renderManualList(questions: readonly ManualLookQuestion[]) {
  return (
    <div className="flex flex-col gap-1.5 pt-1 text-[14px]">
      <span className="font-bold text-ink">{MANUAL_LOOK_TITLE}</span>
      <ul className="flex flex-col gap-1">
        {questions.map((q) => (
          <li key={q.questionId}>
            <Link
              href={`/moderation/questions/${q.questionId}`}
              className={`${TOUCH_TARGET_CLASS} inline-flex items-center font-bold text-accent-text hover:underline`}
            >
              {formatLetter(q.letter, q.locale)} — {q.clue}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function renderOutcomeBlock(
  outcome: NonNullable<RevokeFlowState["lastOutcome"]>,
  focusRef: MembersWiring["ref"] | undefined,
) {
  const feedback = describeRevokeOutcome(outcome);

  return (
    <div
      role={feedback.kind === "error" ? "alert" : "status"}
      tabIndex={-1}
      ref={focusRef?.(outcome.memberId, "result")}
      className={`flex flex-col gap-3 rounded-control border-2 bg-paper p-5 text-[15px] ${
        feedback.kind === "error" ? "border-error text-error" : "border-line text-ink"
      }`}
    >
      <p>{feedback.text}</p>

      {feedback.manualQuestions.length > 0 ? renderManualList(feedback.manualQuestions) : null}
    </div>
  );
}
