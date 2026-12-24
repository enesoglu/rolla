import Link from "next/link";

import type { ReportType } from "../../lib/moderation-types";
import type { QueueGroup } from "../../lib/queue-grouping";
import { TOUCH_TARGET_CLASS } from "../play/touch-target";
import { summarizeReports } from "./labels";
import { QuestionRow, ROW_LINK_CLASS } from "./question-row";

export const QUEUE_FILTER_ORDER: readonly ReportType[] = [
  "alt_answer_valid",
  "wrong_answer",
  "bad_clue",
  "inappropriate",
];

export const QUEUE_FILTER_LABELS: Record<ReportType, string> = {
  alt_answer_valid: "Benim cevabım da doğru",
  wrong_answer: "Cevap yanlış",
  bad_clue: "Tanım bozuk",
  inappropriate: "Uygunsuz",
};

const istanbulDayKey = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Istanbul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const istanbulShortDate = new Intl.DateTimeFormat("tr-TR", {
  timeZone: "Europe/Istanbul",
  day: "numeric",
  month: "long",
  year: "numeric",
});

function dayIndex(date: Date): number {
  const [y, m, d] = istanbulDayKey.format(date).split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** "Bugün", "Dün", "2 gün önce" or full date in Istanbul time. */
function formatRelativeDay(date: Date, now: Date = new Date()): string {
  const diff = dayIndex(now) - dayIndex(date);
  if (diff === 0) return "Bugün";
  if (diff === 1) return "Dün";
  if (diff > 1 && diff < 30) return `${diff} gün önce`;
  return istanbulShortDate.format(date);
}

function renderGroup(group: QueueGroup) {
  const newestReport = group.reports[0];

  return QuestionRow({
    questionId: group.questionId,
    locale: group.locale,
    letter: group.letter,
    clue: group.clue,
    subtitle: (
      <p className="break-words text-[14px] text-quiet lg:text-[15px]">
        Cevap: {group.canonicalAnswer ?? "—"}
      </p>
    ),
    meta: (
      <>
        {summarizeReports(group.reports).map((sentence) => (
          <p key={sentence} className="break-words text-[15px] text-ink">
            {sentence}
          </p>
        ))}
        {newestReport ? (
          <p className="text-[14px] text-quiet">
            {formatRelativeDay(newestReport.createdAt)}
          </p>
        ) : null}
      </>
    ),
    action: (
      <Link
        href={`/moderation/questions/${group.questionId}`}
        className={ROW_LINK_CLASS}
      >
        İncele
      </Link>
    ),
  });
}

/** One link per report type plus "Hepsi"; the active one carries the blue dot. */
function renderFilter(activeType: ReportType | null) {
  const items: { type: ReportType | null; label: string; href: string }[] = [
    { type: null, label: "Hepsi", href: "/moderation" },
    ...QUEUE_FILTER_ORDER.map((type) => ({
      type,
      label: QUEUE_FILTER_LABELS[type],
      href: `/moderation?type=${type}`,
    })),
  ];

  return (
    <nav
      aria-label="Şikâyet türüne göre filtrele"
      className="flex flex-wrap items-center gap-x-7 gap-y-1"
    >
      {items.map((item) => {
        const active = item.type === activeType;
        return (
          <Link
            key={item.type ?? "all"}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`${TOUCH_TARGET_CLASS} inline-flex items-center gap-2 text-[15px] transition-colors lg:text-[16px] ${
              active
                ? "font-bold text-ink"
                : "font-medium text-quiet hover:text-ink"
            }`}
          >
            {active ? (
              <span
                aria-hidden="true"
                className="inline-block h-2 w-2 shrink-0 rounded-full bg-accent-text"
              />
            ) : null}
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * Pending reports grouped by question, with the type filter.
 * Deliberately hook-free: it can be rendered on the server and walked in tests without a DOM.
 */
export function QueueSection({
  groups,
  activeType = null,
}: {
  groups: QueueGroup[];
  /** The report type the queue is filtered to; null for all. */
  activeType?: ReportType | null;
}) {
  return (
    <section
      aria-labelledby="queue-heading"
      className="flex w-full min-w-0 flex-col gap-5 lg:gap-6"
    >
      <h1
        id="queue-heading"
        className="text-[44px] font-extrabold leading-[1.04] tracking-[-0.03em] text-ink tabular-nums sm:text-[56px] lg:text-[72px]"
      >
        {groups.length} soru bekliyor
      </h1>

      {renderFilter(activeType)}

      {groups.length === 0 ? (
        <p className="border-t border-line py-6 text-[15px] text-quiet">
          {activeType
            ? "Bu türde bekleyen şikâyet yok."
            : "Bekleyen şikâyet yok."}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line border-y border-line">
          {groups.map(renderGroup)}
        </ul>
      )}
    </section>
  );
}
