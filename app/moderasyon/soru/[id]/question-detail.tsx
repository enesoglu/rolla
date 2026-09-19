import Link from "next/link";

import type {
  DetailAnswer,
  DetailRejectedAnswer,
  DetailRevision,
  QuestionDetail,
} from "../../../../lib/moderation-question";
import { REPORT_STATUSES } from "../../../../lib/moderation-types";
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

function renderAnswer(answer: DetailAnswer) {
  return (
    <li
      key={answer.id}
      className="flex flex-wrap items-baseline gap-sm rounded-sm border border-border bg-background p-sm text-sm"
    >
      <strong>{answer.answerText}</strong>
      {answer.isCanonical ? (
        <span className="rounded-sm bg-accent px-sm text-accent-foreground">kanonik</span>
      ) : null}
      <span className="text-muted">{ANSWER_ORIGIN_LABELS[answer.origin]}</span>
    </li>
  );
}

function renderRejected(rejected: DetailRejectedAnswer) {
  return (
    <li
      key={rejected.normalizedAnswer}
      className="flex flex-wrap items-baseline gap-sm rounded-sm border border-border bg-background p-sm text-sm"
    >
      <strong>{rejected.displayText}</strong>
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
      className="flex flex-col gap-xs rounded-sm border border-border bg-background p-sm text-sm"
    >
      <span className="font-bold">
        {REVISION_TYPE_LABELS[revision.type]}
        {revision.revertedAt ? " · geri alındı" : ""}
      </span>
      <span>{describeRevision(revision.type, revision.before, revision.after)}</span>
      {revision.reason ? <span className="whitespace-pre-wrap">{revision.reason}</span> : null}
      <span className="text-muted">
        {revision.appliedBy ?? "Otomatik"} · {formatDateTime(revision.createdAt)}
        {revision.sourceReportIds.length > 0
          ? ` · Şikâyet: ${revision.sourceReportIds.map((id) => `#${id}`).join(", ")}`
          : ""}
      </span>
    </li>
  );
}

/**
 * The single screen for judging one question. Hook-free on purpose: it can be
 * rendered on the server and walked in tests without a DOM.
 */
export function QuestionDetailView({ detail }: { detail: QuestionDetail }) {
  const { question, answers, stats, topRejected, reports, reportCounts, revisions } = detail;

  const statRows: [string, number][] = [
    ["Gösterilme", stats.shown],
    ["Doğru", stats.correct],
    ["Yanlış", stats.wrong],
    ["Pas", stats.passed],
    ["Anında pas", stats.instantPass],
  ];

  return (
    <div className="flex flex-col gap-lg">
      <header className="flex flex-col gap-sm">
        <Link
          href="/moderasyon"
          className={`${TOUCH_TARGET_CLASS} inline-flex items-center text-sm underline`}
        >
          ← Kuyruğa dön
        </Link>

        <div className="flex items-baseline gap-sm">
          <strong className="text-2xl">{formatLetter(question.letter)}</strong>
          <span className="text-lg">{question.clue}</span>
        </div>

        <p className="text-sm text-muted">
          Durum: {QUESTION_STATUS_LABELS[question.status]} · Zorluk: {question.difficulty}
        </p>
      </header>

      <section aria-labelledby="answers-heading" className="flex flex-col gap-sm">
        <h2 id="answers-heading" className="text-xl font-bold">
          Kabul edilen cevaplar
        </h2>
        {answers.length === 0 ? (
          <p className="text-sm text-muted">Kabul edilen cevap yok.</p>
        ) : (
          <ul className="flex flex-col gap-xs">{answers.map(renderAnswer)}</ul>
        )}
      </section>

      <section aria-labelledby="stats-heading" className="flex flex-col gap-sm">
        <h2 id="stats-heading" className="text-xl font-bold">
          Oynanış sayaçları
        </h2>
        <dl className="grid grid-cols-2 gap-sm text-sm">
          {statRows.map(([label, value]) => (
            <div key={label} className="flex justify-between rounded-sm bg-surface p-sm">
              <dt>{label}</dt>
              <dd className="font-bold">{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="rejected-heading" className="flex flex-col gap-sm">
        <h2 id="rejected-heading" className="text-xl font-bold">
          En çok tekrar eden reddedilen cevaplar
        </h2>
        {topRejected.length === 0 ? (
          <p className="text-sm text-muted">Reddedilen cevap kaydı yok.</p>
        ) : (
          <ul className="flex flex-col gap-xs">{topRejected.map(renderRejected)}</ul>
        )}
      </section>

      <section aria-labelledby="reports-heading" className="flex flex-col gap-sm">
        <h2 id="reports-heading" className="text-xl font-bold">
          Şikâyetler
        </h2>
        <p className="text-sm text-muted">
          {REPORT_STATUSES.map((status) => `${REPORT_STATUS_LABELS[status]} ${reportCounts[status]}`).join(
            " · ",
          )}
        </p>
        {reports.length === 0 ? (
          <p className="text-sm text-muted">Bu soruya şikâyet yok.</p>
        ) : (
          <ul className="flex flex-col gap-xs">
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

      <section aria-labelledby="revisions-heading" className="flex flex-col gap-sm">
        <h2 id="revisions-heading" className="text-xl font-bold">
          Değişiklik geçmişi
        </h2>
        {revisions.length === 0 ? (
          <p className="text-sm text-muted">Bu soruda henüz değişiklik yok.</p>
        ) : (
          <ul className="flex flex-col gap-xs">{revisions.map(renderRevision)}</ul>
        )}
      </section>
    </div>
  );
}
