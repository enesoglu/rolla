import { Fragment, type ReactNode, type Ref } from "react";
import Link from "next/link";

import type { ManualLookQuestion } from "../../../lib/revoke-contributions";
import type { MemberFilter, MemberListResult, MemberRow } from "../../../lib/members";
import type { MemberListThresholds } from "../../../lib/moderation-thresholds";
import { TOUCH_TARGET_CLASS } from "../../play/touch-target";
import { SECONDARY_BUTTON_CLASS } from "../../ui-classes";
import { ConfirmDialog } from "../confirm-dialog";
import { AlertIcon, CheckIcon } from "../icons";
import { QuestionRow } from "../question-row";
import {
  describeRevokeOutcome,
  formatMemberAccuracy,
  formatReviewCount,
  formatTrustScore,
  MANUAL_LOOK_TITLE,
  REVOKE_COUNTS_CHANGED_TEXT,
  REVOKE_PROGRESS_TEXT,
  revokeConfirmationHeading,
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
  dialogRef?: Ref<HTMLDivElement>;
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
 * Admin members screen: table on desktop, stacked rows on phones, a dialog that
 * asks before a revocation, and its summary under the member's row with links to
 * any questions left for a manual look. Hook-free so tests walk its React element
 * tree directly without a DOM.
 */
export function MembersView({
  list,
  thresholds,
  state,
  flow,
  focusRef,
  manualByMember = {},
  dialogRef,
}: MembersViewProps) {
  const { rows, filter, page, totalPages, counts } = list;
  const minAccPercent = Math.round(thresholds.lowAccuracyRate * 100);

  return (
    <div className="min-h-dvh bg-paper text-ink">
      {/* The page behind the open dialog is inert. */}
      <div inert={state.confirming !== null || undefined} className="flex min-h-dvh flex-col">
        {ModerationHeader({ active: "members", isAdmin: true })}

        <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col items-start gap-[18px] px-5 pb-16 pt-2 sm:px-8 lg:gap-6 lg:px-16 lg:pt-4">
          <header className="flex w-full flex-col items-start">
            <h1 className="text-[44px] font-extrabold leading-[1.04] tracking-[-0.03em] text-ink sm:text-[56px] lg:text-[72px]">
              Üyeler
            </h1>

            <nav
              aria-label="Üye filtresi"
              className="mt-2.5 flex flex-wrap items-center gap-x-[22px] gap-y-1"
            >
              <Link
                href={filterHref("low_accuracy")}
                aria-current={filter === "low_accuracy" ? "page" : undefined}
                className={`${TOUCH_TARGET_CLASS} inline-flex items-center gap-2 text-[16px] transition-colors ${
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
                className={`${TOUCH_TARGET_CLASS} inline-flex items-center gap-2 text-[16px] transition-colors ${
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

            <p className="max-w-text text-[15px] leading-[1.4] text-quiet lg:text-[16px]">
              {filter === "low_accuracy"
                ? `En az ${thresholds.minResolvedReports} bildirimi sonuçlanmış ve isabeti %${minAccPercent}’ın altında olan üyeler.`
                : `Tüm üyeler (sayfa başına ${thresholds.pageSize} üye).`}
            </p>
          </header>

          {rows.length === 0 ? (
            <p className="w-full border-t border-line py-6 text-[15px] text-quiet">
              {filter === "low_accuracy" ? "Düşük isabetli üye yok." : "Gösterilecek üye yok."}
            </p>
          ) : (
            <table className="block w-full border-collapse text-left text-[15px] md:table lg:text-[16px]">
              <thead className="hidden md:table-header-group">
                <tr className="border-t border-line text-[14px] text-quiet">
                  <th scope="col" className="whitespace-nowrap py-3.5 pr-4 font-medium lg:w-[28%]">
                    Üye
                  </th>
                  <th scope="col" className="whitespace-nowrap py-3.5 pr-4 font-medium lg:w-[26%]">
                    İsabet
                  </th>
                  <th scope="col" className="whitespace-nowrap py-3.5 pr-4 font-medium lg:w-[14.5%]">
                    Güven puanı
                  </th>
                  <th scope="col" className="whitespace-nowrap py-3.5 pr-4 font-medium">
                    İnceleme
                  </th>
                  <th scope="col" className="whitespace-nowrap py-3.5 text-right font-medium">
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

      {renderConfirmation(state, flow, focusRef, dialogRef)}
    </div>
  );
}

function renderConfirmation(
  { confirming, busy }: RevokeFlowState,
  flow: Flow,
  focusRef: MembersWiring["ref"] | undefined,
  dialogRef: Ref<HTMLDivElement> | undefined,
) {
  if (confirming === null) return null;

  return ConfirmDialog({
    title: revokeConfirmationHeading(confirming.displayName),
    confirmLabel: "Katkılarını geri al",
    busy,
    onConfirm: () => void flow.confirm(),
    onCancel: () => flow.cancel(),
    dialogRef,
    cancelRef: focusRef?.(confirming.memberId, "confirmation"),
    children: (
      <>
        {confirming.countsChanged ? (
          <p role="status" className="flex items-start gap-2 font-bold text-error">
            <AlertIcon />
            <span>{REVOKE_COUNTS_CHANGED_TEXT}</span>
          </p>
        ) : null}
        <p>{revokeConfirmationSummary(confirming.preview)}</p>
      </>
    ),
  });
}

/** One figure of a member: a table cell on desktop, label and value side by side on phones. */
function renderFigure(label: string, value: string) {
  return (
    <td className="grid grid-cols-[120px_minmax(0,1fr)] text-ink md:table-cell md:py-3.5 md:pr-4 md:align-middle">
      <span className="text-quiet md:hidden">{label}</span>
      {/* Numbers never wrap: a wrapped figure squeezes every other column. */}
      <span className="md:whitespace-nowrap">{value}</span>
    </td>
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
  const outcome =
    state.lastOutcome?.memberId === member.userId ? state.lastOutcome : null;
  const isRevoked =
    member.contributionsRevokedAt !== null || Boolean(outcome?.result.ok);
  const role = roleNote(member.role);
  const isSubmittingRow = state.submittingMemberId === member.userId;
  // After a reload or a refresh the outcome is gone; the list is read from the database.
  const showPersistedManual = isRevoked && outcome === null && persistedManual.length > 0;
  const hasUnderRow =
    isLoadingRow ||
    isSubmittingRow ||
    outcome !== null ||
    showPersistedManual;

  return (
    <Fragment key={member.userId}>
      <tr className="flex flex-col gap-1 border-t border-line pb-5 pt-4 md:table-row md:h-20">
        <td className="block md:table-cell md:py-3.5 md:pr-4 md:align-middle">
          <strong className="block text-[17px] font-bold leading-[1.4] text-ink lg:text-[18px]">
            {member.displayName}
          </strong>
          {role ? <span className="block text-[14px] text-quiet">{role}</span> : null}
        </td>

        {renderFigure("İsabet", formatMemberAccuracy(member.reportsAccurate, member.reportsResolved))}
        {renderFigure("Güven puanı", formatTrustScore(member.trustScore))}
        {renderFigure("İnceleme", formatReviewCount(member.reviewCount))}

        <td className="block pt-1.5 empty:hidden md:table-cell md:py-3.5 md:text-right md:align-middle">
          {isRevoked ? (
            <span className="text-quiet">Katkıları geri alındı</span>
          ) : member.role === "admin" ? (
            <span className="hidden text-quiet md:inline">—</span>
          ) : (
            <button
              type="button"
              ref={focusRef?.(member.userId, "trigger")}
              aria-label={revokeTriggerName(member.displayName)}
              aria-disabled={state.busy}
              onClick={() => {
                if (state.busy) return;
                void flow.ask(member.userId, member.displayName);
              }}
              className={`${SECONDARY_BUTTON_CLASS} mt-1.5 h-12 w-full text-[16px] md:mt-0 md:h-[52px] md:w-auto md:min-w-[200px]`}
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

            {outcome ? renderOutcomeBlock(outcome, focusRef) : null}

            {showPersistedManual ? renderManualList(persistedManual) : null}
          </td>
        </tr>
      ) : null}
    </Fragment>
  );
}

/** Lined up with the text of the result above it, which starts after its icon. */
function renderManualList(questions: readonly ManualLookQuestion[]) {
  return (
    <div className="flex flex-col md:pl-8">
      <span className="font-bold text-ink">{MANUAL_LOOK_TITLE}</span>
      <ul className="flex flex-col divide-y divide-line">
        {questions.map((question) => QuestionRow(question))}
      </ul>
    </div>
  );
}

const OUTCOME_ICONS = {
  done: <CheckIcon />,
  notice: null,
  error: <AlertIcon />,
} satisfies Record<string, ReactNode>;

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
      className={`flex flex-col gap-5 outline-none ${
        feedback.kind === "error" ? "text-error" : "text-ink"
      }`}
    >
      <p className="flex items-start gap-2 leading-[1.4]">
        {OUTCOME_ICONS[feedback.kind]}
        <span>{feedback.text}</span>
      </p>

      {feedback.manualQuestions.length > 0 ? renderManualList(feedback.manualQuestions) : null}
    </div>
  );
}
