import type { DetailRejectedAnswer } from "../../../../lib/moderation-question";
import type {
  ResolveFlow,
  ResolveFlowState,
} from "../../../../lib/resolve-flow";
import { TOUCH_TARGET_CLASS } from "../../../play/touch-target";
import { addAnswerConfirmation, pullConfirmation } from "../../confirmations";
import { resolveMessage } from "../../resolve-messages";

/** A typed or rejected answer can be one long word: the button shrinks and wraps it. */
const ANSWER_BUTTON_WRAP =
  "min-w-0 max-w-full text-left [overflow-wrap:anywhere]";

const BUTTON_CLASS = `${TOUCH_TARGET_CLASS} inline-flex items-center rounded-plate border px-md py-xs text-sm font-semibold aria-disabled:opacity-50`;

export type ReportActionsViewProps = {
  state: ResolveFlowState;
  flow: Pick<ResolveFlow, "run" | "ask" | "confirm" | "cancel">;
  /** The reported question, named in the confirmation. */
  question: { letter: string; clue: string };
  /** How many pending reports the question has: pulling it closes all of them. */
  pendingCount: number;
  /** What the reporting player typed; null when the report carries none. */
  typedAnswer: string | null;
  rejectedAnswers: DetailRejectedAnswer[];
};

/**
 * The buttons that resolve one pending report, and the confirmation panel for
 * the actions that ask first. Hook-free on purpose (like AnswerForm): it can be
 * called as a plain function and its element tree walked in tests without a DOM.
 * All state and every request live in the flow (lib/resolve-flow.ts).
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
    <div className="flex flex-col gap-sm pt-sm">
      {hasAnswerSource ? (
        <div className="flex flex-col gap-xs">
          <span className="text-sm text-muted">
            Cevap olarak ekle ve şikâyeti sonuçlandır:
          </span>
          <div className="flex flex-wrap gap-sm">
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
                className={`${BUTTON_CLASS} ${ANSWER_BUTTON_WRAP} border-success text-success`}
              >
                “{typedAnswer}” (oyuncunun yazdığı)
              </button>
            ) : null}

            {rejectedAnswers.map((rejected) => (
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
                className={`${BUTTON_CLASS} ${ANSWER_BUTTON_WRAP} border-success text-success`}
              >
                “{rejected.displayText}” ({rejected.count} kez reddedildi)
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-sm">
        <button
          type="button"
          aria-disabled={state.busy}
          onClick={() => flow.run("reject")}
          className={`${BUTTON_CLASS} border-danger text-danger`}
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
          className={`${BUTTON_CLASS} border-border`}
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
          className={`${BUTTON_CLASS} border-border`}
        >
          Soruyu emekli et
        </button>
      </div>

      <p className="text-sm text-muted">
        Soruyu çekmek, bu sorunun bekleyen {pendingCount} şikâyetinin hepsini
        sonuçlandırır.
      </p>

      {confirming ? (
        <div
          role="group"
          aria-label="Onay"
          className="flex flex-col gap-sm border-l-4 border-danger pl-md text-sm"
        >
          {confirming.kind === "pull" ? (
            <p>
              {pullConfirmation({
                letter: question.letter,
                clue: question.clue,
                target: confirming.target,
                closeCount: confirming.closeCount,
              })}
            </p>
          ) : (
            <>
              <p>{addAnswerConfirmation()}</p>
              {/* Whitespace is kept as it will be stored: nothing is collapsed or trimmed for show. */}
              <code className="whitespace-pre-wrap break-words font-sans text-base font-bold">
                {confirming.text}
              </code>
            </>
          )}
          <div className="flex flex-wrap gap-sm">
            <button
              type="button"
              aria-disabled={state.busy}
              onClick={() => flow.confirm()}
              className={`${BUTTON_CLASS} border-danger bg-danger text-accent-foreground`}
            >
              Onayla
            </button>
            <button
              type="button"
              onClick={() => flow.cancel()}
              className={`${BUTTON_CLASS} border-border`}
            >
              Vazgeç
            </button>
          </div>
        </div>
      ) : null}

      {message ? (
        <p
          role="status"
          className={`text-sm ${message.kind === "error" ? "text-danger" : ""}`}
        >
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
