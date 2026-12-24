import type { DetailRejectedAnswer } from "../../../../lib/moderation-question";
import type {
  ResolveFlow,
  ResolveFlowState,
} from "../../../../lib/resolve-flow";
import {
  DANGER_OUTLINE_BUTTON_CLASS,
  DANGER_SOLID_BUTTON_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from "../../../ui-classes";
import { addAnswerConfirmation, pullConfirmation } from "../../confirmations";
import { resolveMessage } from "../../resolve-messages";
import type { Locale } from "../../../../lib/texts";

/** A typed or rejected answer can be one long word: the button shrinks and wraps it. */
const ANSWER_BUTTON_WRAP =
  "min-w-0 max-w-full text-left [overflow-wrap:anywhere]";

function AlertIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

export type ReportActionsViewProps = {
  state: ResolveFlowState;
  flow: Pick<ResolveFlow, "run" | "ask" | "confirm" | "cancel">;
  /** The reported question, named in the confirmation. */
  question: { locale: Locale; letter: string; clue: string };
  /** How many pending reports the question has: pulling it closes all of them. */
  pendingCount: number;
  /** What the reporting player typed; null when the report carries none. */
  typedAnswer: string | null;
  rejectedAnswers: DetailRejectedAnswer[];
};

/**
 * The buttons that resolve one pending report,
 * and the confirmation panel for the actions that ask first. Hook-free on
 * purpose (like AnswerForm): it can be called as a plain function and its
 * element tree walked in tests without a DOM. All state and every request live
 * in the flow (lib/resolve-flow.ts).
 *
 * `aria-disabled` only mirrors the flow's own lock — native `disabled` would
 * swallow mousedown.
 */
export function ReportActionsView({
  state,
  flow,
  question,
  pendingCount,
  typedAnswer,
  rejectedAnswers,
}: ReportActionsViewProps) {
  const hasAnswerSource = typedAnswer !== null || rejectedAnswers.length > 0;
  const message = state.lastResult ? resolveMessage(state.lastResult) : null;
  const confirming = state.confirming;

  return (
    <div className="flex flex-col gap-4 pt-3">
      {hasAnswerSource ? (
        <div className="flex flex-col gap-2.5">
          <span className="text-[14px] text-quiet">
            Cevap olarak ekle ve şikâyeti sonuçlandır:
          </span>
          <div className="flex flex-wrap gap-3">
            {typedAnswer !== null ? (
              <button
                type="button"
                aria-disabled={state.busy}
                onClick={() =>
                  flow.ask({
                    kind: "add-answer",
                    source: { source: "typed" },
                    // The server stores the trimmed text; this is what it will store.
                    text: typedAnswer.trim(),
                  })
                }
                className={`${PRIMARY_BUTTON_CLASS} ${ANSWER_BUTTON_WRAP} h-auto min-h-[52px] py-2.5 text-[15px]`}
              >
                “{typedAnswer}” (oyuncunun yazdığı)
              </button>
            ) : null}

            {rejectedAnswers.map((rejected, index) => (
              <button
                key={rejected.normalizedAnswer}
                type="button"
                aria-disabled={state.busy}
                onClick={() =>
                  flow.ask({
                    kind: "add-answer",
                    source: {
                      source: "rejected",
                      normalizedAnswer: rejected.normalizedAnswer,
                    },
                    text: rejected.displayText,
                  })
                }
                className={`${
                  typedAnswer === null && index === 0
                    ? PRIMARY_BUTTON_CLASS
                    : SECONDARY_BUTTON_CLASS
                } ${ANSWER_BUTTON_WRAP} h-auto min-h-[52px] py-2.5 text-[15px]`}
              >
                “{rejected.displayText}” ({rejected.count} kez reddedildi)
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          aria-disabled={state.busy}
          onClick={() => flow.run("reject")}
          className={`${SECONDARY_BUTTON_CLASS} h-[52px] text-[15px]`}
        >
          Reddet
        </button>

        <button
          type="button"
          aria-disabled={state.busy}
          onClick={() =>
            flow.ask({
              kind: "pull",
              target: "quarantined",
              closeCount: pendingCount,
            })
          }
          className={`${SECONDARY_BUTTON_CLASS} h-[52px] text-[15px]`}
        >
          Soruyu karantinaya al
        </button>

        <button
          type="button"
          aria-disabled={state.busy}
          onClick={() =>
            flow.ask({
              kind: "pull",
              target: "retired",
              closeCount: pendingCount,
            })
          }
          className={`${DANGER_OUTLINE_BUTTON_CLASS} h-[52px] text-[15px]`}
        >
          Soruyu emekli et
        </button>
      </div>

      <p className="text-[14px] text-quiet">
        Soruyu çekmek, bu sorunun bekleyen {pendingCount} şikâyetinin hepsini
        sonuçlandırır.
      </p>

      {confirming ? (
        <div
          role="group"
          aria-label="Onay"
          className="flex flex-col gap-3 rounded-control border-2 border-error bg-paper p-5 text-[15px] text-ink"
        >
          {confirming.kind === "pull" ? (
            <p className="leading-[1.45]">
              {pullConfirmation({
                locale: question.locale,
                letter: question.letter,
                clue: question.clue,
                target: confirming.target,
                closeCount: confirming.closeCount,
              })}
            </p>
          ) : (
            <>
              <p className="leading-[1.45]">{addAnswerConfirmation()}</p>
              {/* Whitespace is kept as it will be stored: nothing is collapsed or trimmed for show. */}
              <code className="whitespace-pre-wrap break-words font-sans text-base font-bold text-ink">
                {confirming.text}
              </code>
            </>
          )}
          <div className="flex flex-wrap gap-3 pt-1">
            <button
              type="button"
              aria-disabled={state.busy}
              onClick={() => flow.confirm()}
              className={`${DANGER_SOLID_BUTTON_CLASS} h-12 text-[15px]`}
            >
              Onayla
            </button>
            <button
              type="button"
              onClick={() => flow.cancel()}
              className={`${SECONDARY_BUTTON_CLASS} h-12 text-[15px]`}
            >
              Vazgeç
            </button>
          </div>
        </div>
      ) : null}

      {message ? (
        <p
          role="status"
          className={`flex items-center gap-2 text-[14px] font-medium ${
            message.kind === "error" ? "text-error" : "text-ink"
          }`}
        >
          {message.kind === "error" ? <AlertIcon /> : null}
          <span>{message.text}</span>
        </p>
      ) : null}
    </div>
  );
}
