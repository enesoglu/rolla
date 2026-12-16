import Link from "next/link";

import type {
  DetailAnswer,
  DetailRejectedAnswer,
  DetailRevision,
  QuestionDetail,
} from "../../../../lib/moderation-question";
import { REPORT_STATUSES } from "../../../../lib/moderation-types";
import { StaticPlate } from "../../../play/plate";
import { TOUCH_TARGET_CLASS } from "../../../play/touch-target";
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

const ROW_CLASS =
  "flex flex-wrap items-baseline gap-x-md gap-y-xs border-t border-border py-sm text-sm";

function renderAnswer(answer: DetailAnswer) {
  return (
    <li key={answer.id} className={ROW_CLASS}>
      <strong className="text-base min-w-0 max-w-full [overflow-wrap:anywhere]">
        {answer.answerText}
      </strong>
      {answer.isCanonical ? (
        <span className="rounded-plate bg-accent px-sm text-accent-foreground">
          kanonik
        </span>
      ) : null}
      <span className="text-muted">{ANSWER_ORIGIN_LABELS[answer.origin]}</span>
    </li>
  );
}

function renderRejected(rejected: DetailRejectedAnswer) {
  return (
    <li key={rejected.normalizedAnswer} className={ROW_CLASS}>
      <strong className="text-base min-w-0 max-w-full [overflow-wrap:anywhere]">
        {rejected.displayText}
      </strong>
      {rejected.displayText !== rejected.normalizedAnswer ? (
        <span className="text-muted">({rejected.normalizedAnswer})</span>
      ) : null}
      <span>{rejected.count} kez</span>
    </li>
  );
}

function renderRevision(revision: DetailRevision) {
  return (
    <li
      key={revision.id}
      className="flex flex-col gap-xs border-t border-border py-md text-sm"
    >
      <p className="flex flex-wrap items-baseline gap-x-md">
        <strong className="text-base">
          {REVISION_TYPE_LABELS[revision.type]}
        </strong>
        {revision.revertedAt ? (
          <span className="text-muted">geri alındı</span>
        ) : null}
      </p>
      <p className="break-words">
        {describeRevision(revision.type, revision.before, revision.after)}
      </p>
      {revision.reason ? (
        <p className="break-words whitespace-pre-wrap">{revision.reason}</p>
      ) : null}
      <p className="flex flex-wrap gap-x-md text-muted">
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

const SECTION_CLASS = "flex flex-col gap-sm";
const HEADING_CLASS = "text-2xl";

/**
 * The single screen for judging one question: the question and its status on
 * top, the reports with their resolve buttons right under it, then the
 * answers, the counters and the history. Hook-free on purpose: it can be
 * rendered on the server and walked in tests without a DOM.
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

  const statRows: [string, number][] = [
    ["Gösterilme", stats.shown],
    ["Doğru", stats.correct],
    ["Yanlış", stats.wrong],
    ["Pas", stats.passed],
    ["Anında pas", stats.instantPass],
  ];

  return (
    <div className="flex w-full flex-col gap-lg">
      <header className="flex flex-col items-start gap-sm">
        <Link
          href="/moderation"
          className={`${TOUCH_TARGET_CLASS} inline-flex items-center font-bold text-accent hover:underline`}
        >
          ← Kuyruğa dön
        </Link>

        <div className="flex items-start gap-md">
          <StaticPlate letter={question.letter} state="idle" />
          <span className="sr-only">{formatLetter(question.letter)} harfi</span>
          <h1 className="min-w-0 text-2xl leading-snug break-words">
            {question.clue}
          </h1>
        </div>

        <p className="flex flex-wrap gap-x-md text-sm">
          <span>
            Durum: <strong>{QUESTION_STATUS_LABELS[question.status]}</strong>
          </span>
          <span>Zorluk: {question.difficulty}</span>
        </p>
      </header>

      <section aria-labelledby="reports-heading" className={SECTION_CLASS}>
        <h2 id="reports-heading" className={HEADING_CLASS}>
          Şikâyetler
        </h2>
        <p className="flex flex-wrap gap-x-md text-sm text-muted">
          {REPORT_STATUSES.map((status) => (
            <span key={status}>
              {REPORT_STATUS_LABELS[status]} {reportCounts[status]}
            </span>
          ))}
        </p>
        {reports.length === 0 ? (
          <p className="text-sm text-muted">Bu soruya şikâyet yok.</p>
        ) : (
          <ul className="flex flex-col">
            {reports.map((report) =>
              renderReportItem(
                report,
                report.status === "pending" ? (
                  <ReportActions
                    reportId={report.reportId}
                    question={{ letter: question.letter, clue: question.clue }}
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
          <p className="text-sm text-muted">Kabul edilen cevap yok.</p>
        ) : (
          <ul className="flex flex-col">{answers.map(renderAnswer)}</ul>
        )}
      </section>

      <section aria-labelledby="stats-heading" className={SECTION_CLASS}>
        <h2 id="stats-heading" className={HEADING_CLASS}>
          Oynanış sayaçları
        </h2>
        <table
          aria-labelledby="stats-heading"
          className="w-full text-left text-sm tabular-nums"
        >
          <thead>
            <tr>
              {statRows.map(([label]) => (
                <th
                  key={label}
                  scope="col"
                  className="pr-sm pb-xs font-sans font-semibold text-muted"
                >
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="border-t border-border">
              {statRows.map(([label, value]) => (
                <td key={label} className="py-sm pr-sm text-xl font-bold">
                  {value}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </section>

      <section aria-labelledby="rejected-heading" className={SECTION_CLASS}>
        <h2 id="rejected-heading" className={HEADING_CLASS}>
          En çok tekrar eden reddedilen cevaplar
        </h2>
        {topRejected.length === 0 ? (
          <p className="text-sm text-muted">Reddedilen cevap kaydı yok.</p>
        ) : (
          <ul className="flex flex-col">{topRejected.map(renderRejected)}</ul>
        )}
      </section>

      <section aria-labelledby="revisions-heading" className={SECTION_CLASS}>
        <h2 id="revisions-heading" className={HEADING_CLASS}>
          Değişiklik geçmişi
        </h2>
        {revisions.length === 0 ? (
          <p className="text-sm text-muted">Bu soruda henüz değişiklik yok.</p>
        ) : (
          <ul className="flex flex-col">{revisions.map(renderRevision)}</ul>
        )}
      </section>
    </div>
  );
}
