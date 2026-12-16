import { Fragment } from "react";
import Link from "next/link";

import type { ManualLookQuestion } from "../../../lib/revoke-contributions";
import type { MemberFilter, MemberListResult, MemberRow } from "../../../lib/members";
import type { MemberListThresholds } from "../../../lib/moderation-thresholds";
import { TOUCH_TARGET_CLASS } from "../../play/touch-target";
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
import { ModerationNav } from "../moderation-nav";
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
    <main className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col items-start gap-lg px-md py-lg sm:p-lg">
      {ModerationNav({ active: "members", isAdmin: true })}

      <header className="flex w-full flex-col items-start gap-sm">
        <h1 className="text-3xl font-bold leading-tight">Üyeler</h1>

        <nav aria-label="Üye filtresi" className="flex flex-wrap items-center gap-x-lg gap-y-xs">
          <Link
            href={filterHref("low_accuracy")}
            aria-current={filter === "low_accuracy" ? "page" : undefined}
            className={`${TOUCH_TARGET_CLASS} inline-flex items-center text-sm font-bold ${
              filter === "low_accuracy"
                ? "text-foreground underline underline-offset-4"
                : "text-accent hover:underline"
            }`}
          >
            Düşük isabet ({counts.lowAccuracy})
          </Link>

          <Link
            href={filterHref("all")}
            aria-current={filter === "all" ? "page" : undefined}
            className={`${TOUCH_TARGET_CLASS} inline-flex items-center text-sm font-bold ${
              filter === "all"
                ? "text-foreground underline underline-offset-4"
                : "text-accent hover:underline"
            }`}
          >
            Herkes ({counts.all})
          </Link>
        </nav>

        <p className="max-w-text text-sm text-muted">
          {filter === "low_accuracy"
            ? `En az ${thresholds.minResolvedReports} bildirimi sonuçlanmış ve isabeti %${minAccPercent}'ın altında olan üyeler.`
            : `Tüm üyeler (sayfa başına ${thresholds.pageSize} üye).`}
        </p>
      </header>

      {rows.length === 0 ? (
        <p className="text-sm text-muted">
          {filter === "low_accuracy" ? "Düşük isabetli üye yok." : "Gösterilecek üye yok."}
        </p>
      ) : (
        <table className="block w-full border-collapse text-left text-sm md:table">
          <thead className="hidden md:table-header-group">
            <tr className="border-t border-border text-xs text-muted">
              <th scope="col" className="py-3 pr-md font-semibold">
                Üye
              </th>
              <th scope="col" className="py-3 pr-md font-semibold">
                İsabet
              </th>
              <th scope="col" className="py-3 pr-md font-semibold">
                Güven puanı
              </th>
              <th scope="col" className="py-3 pr-md font-semibold">
                İnceleme
              </th>
              <th scope="col" className="py-3 text-right font-semibold">
                Katkı durumu
              </th>
            </tr>
          </thead>

          <tbody className="block md:table-row-group">
            {rows.map((member) =>
              renderMemberRows(member, state, flow, focusRef, manualByMember[member.userId] ?? []),
            )}
          </tbody>
        </table>
      )}

      {totalPages > 1 || page > 1 ? (
        <nav
          aria-label="Sayfalar"
          className="flex w-full flex-wrap items-center gap-md border-t border-border pt-md text-sm"
        >
          {page > 1 ? (
            <Link
              href={filterHref(filter, page - 1)}
              className={`${TOUCH_TARGET_CLASS} inline-flex items-center font-bold text-accent hover:underline`}
            >
              Önceki sayfa
            </Link>
          ) : null}

          <span className="tabular-nums text-muted">
            Sayfa {page} / {totalPages}
          </span>

          {page < totalPages ? (
            <Link
              href={filterHref(filter, page + 1)}
              className={`${TOUCH_TARGET_CLASS} inline-flex items-center font-bold text-accent hover:underline`}
            >
              Sonraki sayfa
            </Link>
          ) : null}
        </nav>
      ) : null}
    </main>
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
      <tr className="flex flex-col gap-xs border-t border-border py-3.5 md:table-row">
        <td className="block md:table-cell md:py-3.5 md:pr-md md:align-middle">
          <strong className="font-bold text-foreground">{member.displayName}</strong>
          {badge ? <span className="ml-xs text-xs text-muted">({badge})</span> : null}
        </td>

        <td className="block tabular-nums md:table-cell md:py-3.5 md:pr-md md:align-middle">
          <span className="text-muted md:hidden">İsabet: </span>
          {formatMemberAccuracy(member.reportsAccurate, member.reportsResolved)}
        </td>

        <td className="block tabular-nums md:table-cell md:py-3.5 md:pr-md md:align-middle">
          <span className="text-muted md:hidden">Güven puanı: </span>
          {formatTrustScore(member.trustScore)}
        </td>

        <td className="block tabular-nums md:table-cell md:py-3.5 md:pr-md md:align-middle">
          <span className="text-muted md:hidden">İnceleme: </span>
          {formatReviewCount(member.reviewCount)}
        </td>

        <td className="block md:table-cell md:py-3.5 md:text-right md:align-middle">
          {isRevoked ? (
            <span className="text-muted">Katkıları geri alındı</span>
          ) : member.role === "admin" ? (
            <span className="text-muted">—</span>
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
              className={`${TOUCH_TARGET_CLASS} inline-flex cursor-pointer items-center font-bold text-danger hover:underline aria-disabled:opacity-40`}
            >
              Katkılarını geri al
            </button>
          )}
        </td>
      </tr>

      {hasUnderRow ? (
        <tr className="block md:table-row">
          <td colSpan={5} className="block pb-md md:table-cell">
            {isLoadingRow ? (
              <p role="status" className="text-sm text-muted">
                Değişiklikler sayılıyor…
              </p>
            ) : null}

            {isSubmittingRow ? (
              <p
                role="status"
                tabIndex={-1}
                ref={focusRef?.(member.userId, "progress")}
                className="text-sm text-muted"
              >
                {REVOKE_PROGRESS_TEXT}
              </p>
            ) : null}

            {confirming ? (
              <div
                role="group"
                aria-label={revokeConfirmationName(confirming.displayName)}
                className="flex flex-col gap-sm rounded-plate border-2 border-danger bg-surface p-md text-sm"
              >
                <h2
                  tabIndex={-1}
                  ref={focusRef?.(member.userId, "confirmation")}
                  className="font-bold text-foreground"
                >
                  {revokeConfirmationHeading(confirming.displayName)}
                </h2>

                {confirming.countsChanged ? (
                  <p role="status" className="font-bold text-danger">
                    {REVOKE_COUNTS_CHANGED_TEXT}
                  </p>
                ) : null}

                <p className="text-foreground">
                  {revokeConfirmationSummary(confirming.preview)}
                </p>

                <div className="flex flex-wrap items-center gap-sm pt-xs">
                  <button
                    type="button"
                    aria-disabled={state.busy}
                    onClick={() => {
                      if (state.busy) return;
                      void flow.confirm();
                    }}
                    className={`${TOUCH_TARGET_CLASS} inline-flex cursor-pointer items-center justify-center rounded-plate border border-border bg-red px-md py-sm font-semibold text-enamel aria-disabled:opacity-40`}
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
                    className={`${TOUCH_TARGET_CLASS} inline-flex cursor-pointer items-center rounded-plate border border-border bg-surface px-md py-sm font-semibold text-foreground aria-disabled:opacity-40`}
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
    <div className="flex flex-col gap-xs text-sm">
      <span className="font-bold">{MANUAL_LOOK_TITLE}</span>
      <ul className="flex flex-col gap-xs">
        {questions.map((q) => (
          <li key={q.questionId}>
            <Link
              href={`/moderation/questions/${q.questionId}`}
              className={`${TOUCH_TARGET_CLASS} inline-flex items-center font-bold text-accent hover:underline`}
            >
              {formatLetter(q.letter)} — {q.clue}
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
      className={`flex flex-col gap-sm rounded-plate border border-border bg-surface p-md text-sm ${
        feedback.kind === "error" ? "text-danger" : "text-foreground"
      }`}
    >
      <p>{feedback.text}</p>

      {feedback.manualQuestions.length > 0 ? renderManualList(feedback.manualQuestions) : null}
    </div>
  );
}
