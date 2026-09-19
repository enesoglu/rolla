import type { DetailRejectedAnswer } from "../../../../lib/moderation-question";
import type { ResolveFlow, ResolveFlowState } from "../../../../lib/resolve-flow";
import { TOUCH_TARGET_CLASS } from "../../../play/touch-target";
import { pullConfirmation } from "../../confirmations";
import { resolveMessage } from "../../resolve-messages";

const BUTTON_CLASS = `${TOUCH_TARGET_CLASS} inline-flex items-center rounded-md border px-md text-sm aria-disabled:opacity-50`;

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
    <div className="flex flex-col gap-sm border-t border-border pt-sm">
      {hasAnswerSource ? (
        <div className="flex flex-col gap-xs">
          <span className="text-xs text-muted">Cevap olarak ekle ve şikâyeti sonuçlandır:</span>
          <div className="flex flex-wrap gap-sm">
            {typedAnswer !== null ? (
              <button
                type="button"
                aria-disabled={state.busy}
                onClick={() => flow.run("add-answer", { source: "typed" })}
                className={`${BUTTON_CLASS} border-success text-success`}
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
                  flow.run("add-answer", {
                    source: "rejected",
                    normalizedAnswer: rejected.normalizedAnswer,
                  })
                }
                className={`${BUTTON_CLASS} border-success text-success`}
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
          onClick={() => flow.ask({ kind: "pull", target: "quarantined", closeCount: pendingCount })}
          className={`${BUTTON_CLASS} border-border`}
        >
          Soruyu karantinaya al
        </button>

        <button
          type="button"
          aria-disabled={state.busy}
          onClick={() => flow.ask({ kind: "pull", target: "retired", closeCount: pendingCount })}
          className={`${BUTTON_CLASS} border-border`}
        >
          Soruyu emekli et
        </button>
      </div>

      <p className="text-xs text-muted">
        Soruyu çekmek, bu sorunun bekleyen {pendingCount} şikâyetinin hepsini sonuçlandırır.
      </p>

      {confirming ? (
        <div
          role="group"
          aria-label="Onay"
          className="flex flex-col gap-sm rounded-md border border-danger bg-background p-sm text-sm"
        >
          <p>
            {pullConfirmation({
              letter: question.letter,
              clue: question.clue,
              target: confirming.target,
              closeCount: confirming.closeCount,
            })}
          </p>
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
        <p role="status" className={`text-sm ${message.kind === "error" ? "text-danger" : ""}`}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
