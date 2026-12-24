import type { CSSProperties } from "react";
import Link from "next/link";

import type {
  DetailAnswer,
  DetailRejectedAnswer,
  DetailRevision,
  QuestionDetail,
} from "../../../../lib/moderation-question";
import { REPORT_STATUSES } from "../../../../lib/moderation-types";
import { StaticPlate } from "../../../play/plate";
import { QUIET_LINK_CLASS } from "../../../ui-classes";
import {
  ANSWER_ORIGIN_LABELS,
  formatDateTime,
  formatLetter,
  QUESTION_STATUS_LABELS,
  REPORT_STATUS_LABELS,
  REVISION_TYPE_LABELS,
} from "../../labels";
import { renderReportItem } from "../../report-item";
import { describeRevision } from "../../revision-summary";
import { ReportActions } from "./report-actions";

const DETAIL_PLATE_STYLE = { "--plate-size": "72px" } as CSSProperties;

function ChevronLeftIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}

function renderAnswer(answer: DetailAnswer) {
  return (
    <li
      key={answer.id}
      className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-3.5 text-[15px]"
    >
      <strong className="min-w-0 max-w-full [overflow-wrap:anywhere] text-[16px] font-bold text-ink">
        {answer.answerText}
      </strong>
      {answer.isCanonical ? (
        <span className="rounded-md bg-accent px-2 py-0.5 text-xs font-bold text-on-accent">
          kanonik
        </span>
      ) : null}
      <span className="ml-auto text-[14px] text-quiet">
        {ANSWER_ORIGIN_LABELS[answer.origin]}
      </span>
    </li>
  );
}

function renderRejected(rejected: DetailRejectedAnswer) {
  return (
    <li
      key={rejected.normalizedAnswer}
      className="flex items-baseline justify-between gap-4 py-3.5 text-[16px]"
    >
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <strong className="min-w-0 max-w-full [overflow-wrap:anywhere] font-medium text-ink">
          {rejected.displayText}
        </strong>
        {rejected.displayText !== rejected.normalizedAnswer ? (
          <span className="text-[14px] text-quiet">({rejected.normalizedAnswer})</span>
        ) : null}
      </div>
      <span className="shrink-0 tabular-nums text-quiet">{rejected.count} kez</span>
    </li>
  );
}

function renderRevision(revision: DetailRevision) {
  return (
    <li key={revision.id} className="flex flex-col gap-1.5 py-4 text-[14px]">
      <p className="flex flex-wrap items-baseline gap-x-3">
        <strong className="text-[15px] font-bold text-ink">
          {REVISION_TYPE_LABELS[revision.type]}
        </strong>
        {revision.revertedAt ? (
          <span className="text-quiet">geri alındı</span>
        ) : null}
      </p>
      <p className="break-words text-[15px] text-ink">
        {describeRevision(revision.type, revision.before, revision.after)}
      </p>
      {revision.reason ? (
        <p className="break-words whitespace-pre-wrap text-quiet">{revision.reason}</p>
      ) : null}
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-quiet">
        <span>{revision.appliedBy ?? "Otomatik"}</span>
        <span>{formatDateTime(revision.createdAt)}</span>
        {revision.sourceReportIds.length > 0 ? (
          <span>
            Şikâyet: {revision.sourceReportIds.map((id) => `#${id}`).join(", ")}
          </span>
        ) : null}
      </p>
    </li>
  );
}

const SECTION_CLASS = "flex min-w-0 flex-col gap-4";
const HEADING_CLASS =
  "text-[22px] font-extrabold tracking-[-0.02em] text-ink lg:text-[24px]";

/**
 * The single screen for judging one question:
 * back link, idle plate + clue + status/answer on top, two-column desktop body
 * with reports, resolve actions, answers and history on the left and play
 * telemetry + repeated wrong answers on the right. Hook-free on purpose so it
 * can be rendered on the server and walked in tests without a DOM.
 */
export function QuestionDetailView({ detail }: { detail: QuestionDetail }) {
  const {
    question,
    answers,
    stats,
    topRejected,
    reports,
    reportCounts,
    revisions,
  } = detail;

  const canonicalAnswer =
    answers.find((a) => a.isCanonical)?.answerText ?? answers[0]?.answerText ?? null;

  const statRows: [string, number][] = [
    ["Gösterilme", stats.shown],
    ["Doğru", stats.correct],
    ["Yanlış", stats.wrong],
    ["Pas", stats.passed],
    ["Anında pas", stats.instantPass],
  ];

  return (
    <div className="flex w-full flex-col gap-10 lg:gap-12">
      <header className="flex flex-col items-start gap-3">
        <Link href="/moderation" className={`${QUIET_LINK_CLASS} gap-1.5`}>
          <ChevronLeftIcon />
          <span>Şikâyetler</span>
        </Link>

        <div className="flex items-start gap-4 lg:gap-5">
          <StaticPlate
            letter={question.letter}
            locale={question.locale}
            state="idle"
            style={DETAIL_PLATE_STYLE}
            className="h-14 w-14 text-[26px] lg:h-[72px] lg:w-[72px] lg:text-[34px]"
          />
          <span className="sr-only">{formatLetter(question.letter, question.locale)} harfi</span>

          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <h1 className="max-w-[28ch] break-words text-[28px] font-extrabold leading-[1.12] tracking-[-0.03em] text-ink sm:text-[36px] lg:text-[42px]">
              {question.clue}
            </h1>

            <p className="flex flex-wrap gap-x-1.5 text-[15px] text-quiet">
              {canonicalAnswer ? <span>Cevap: {canonicalAnswer}.</span> : null}
              <span>{QUESTION_STATUS_LABELS[question.status]},</span>
              <span>Zorluk: {question.difficulty}</span>
            </p>
          </div>
        </div>
      </header>

      <div className="grid w-full grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(340px,460px)] lg:items-start lg:gap-16">
        <div className="flex min-w-0 flex-col gap-12">
          <section aria-labelledby="reports-heading" className={SECTION_CLASS}>
            <div className="flex flex-col gap-1.5">
              <h2 id="reports-heading" className={HEADING_CLASS}>
                Şikâyetler
              </h2>
              <p className="flex flex-wrap gap-x-5 gap-y-1 text-[14px] tabular-nums text-quiet">
                {REPORT_STATUSES.map((status) => (
                  <span key={status}>
                    {REPORT_STATUS_LABELS[status]} {reportCounts[status]}
                  </span>
                ))}
              </p>
            </div>

            {reports.length === 0 ? (
              <p className="border-t border-line py-5 text-[15px] text-quiet">
                Bu soruya şikâyet yok.
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-line border-y border-line">
                {reports.map((report) =>
                  renderReportItem(
                    report,
                    report.status === "pending" ? (
                      <ReportActions
                        reportId={report.reportId}
                        question={{ locale: question.locale, letter: question.letter, clue: question.clue }}
                        pendingCount={reportCounts.pending}
                        typedAnswer={report.userTypedAnswer}
                        rejectedAnswers={topRejected}
                      />
                    ) : null,
                  ),
                )}
              </ul>
            )}
          </section>

          <section aria-labelledby="answers-heading" className={SECTION_CLASS}>
            <h2 id="answers-heading" className={HEADING_CLASS}>
              Kabul edilen cevaplar
            </h2>
            {answers.length === 0 ? (
              <p className="border-t border-line py-5 text-[15px] text-quiet">
                Kabul edilen cevap yok.
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-line border-y border-line">
                {answers.map(renderAnswer)}
              </ul>
            )}
          </section>

          <section aria-labelledby="revisions-heading" className={SECTION_CLASS}>
            <h2 id="revisions-heading" className={HEADING_CLASS}>
              Değişiklik geçmişi
            </h2>
            {revisions.length === 0 ? (
              <p className="border-t border-line py-5 text-[15px] text-quiet">
                Bu soruda henüz değişiklik yok.
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-line border-y border-line">
                {revisions.map(renderRevision)}
              </ul>
            )}
          </section>
        </div>

        <aside className="flex min-w-0 flex-col gap-12">
          <section aria-labelledby="stats-heading" className={SECTION_CLASS}>
            <h2 id="stats-heading" className={HEADING_CLASS}>
              Oyunlarda
            </h2>
            <table
              aria-labelledby="stats-heading"
              className="w-full border-collapse text-[16px] tabular-nums"
            >
              <tbody className="divide-y divide-line border-y border-line">
                {statRows.map(([label, value]) => (
                  <tr key={label}>
                    <th
                      scope="row"
                      className="py-3.5 pr-4 text-left font-normal text-quiet"
                    >
                      {label}
                    </th>
                    <td className="py-3.5 text-right font-bold text-ink">
                      {value}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section aria-labelledby="rejected-heading" className={SECTION_CLASS}>
            <h2 id="rejected-heading" className={HEADING_CLASS}>
              Sık yazılan yanlışlar
            </h2>
            {topRejected.length === 0 ? (
              <p className="border-t border-line py-5 text-[15px] text-quiet">
                Reddedilen cevap kaydı yok.
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-line border-y border-line">
                {topRejected.map(renderRejected)}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
