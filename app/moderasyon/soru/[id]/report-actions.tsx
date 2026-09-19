"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type { DetailRejectedAnswer } from "../../../../lib/moderation-question";
import { createSingleFlight } from "../../../../lib/single-flight";
import { submitResolve, type ResolveAction } from "../../../../lib/submit-resolve";
import { TOUCH_TARGET_CLASS } from "../../../play/touch-target";
import { resolveMessage, type ResolveMessage } from "../../resolve-messages";

const BUTTON_CLASS = `${TOUCH_TARGET_CLASS} inline-flex items-center rounded-md border px-md text-sm aria-disabled:opacity-50`;

/**
 * The buttons that resolve one pending report. A click while a request is in
 * flight is ignored: the lock is synchronous (React state can lag behind two
 * quick clicks) and `aria-disabled` only mirrors it — native `disabled` would
 * swallow mousedown. Ignoring a click is a convenience; the server would
 * resolve the report once anyway.
 *
 * `pendingCount` is how many pending reports the question has: pulling the
 * question closes all of them, and the moderator is told so up front. Adding an
 * answer takes one click: either the answer this report's player typed, or one
 * of the question's most repeated rejected answers.
 */
export function ReportActions({
  reportId,
  pendingCount,
  typedAnswer,
  rejectedAnswers,
}: {
  reportId: number;
  pendingCount: number;
  /** What the reporting player typed; null when the report carries none. */
  typedAnswer: string | null;
  rejectedAnswers: DetailRejectedAnswer[];
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [flight] = useState(() => createSingleFlight(setPending));
  const [message, setMessage] = useState<ResolveMessage | null>(null);

  function resolve(action: ResolveAction, body: unknown = {}) {
    return flight.run(async () => {
      const result = await submitResolve(reportId, action, body);
      setMessage(resolveMessage(result));
      // Whatever the server answered, it now knows better than this page does.
      if (result.ok) router.refresh();
    });
  }

  const hasAnswerSource = typedAnswer !== null || rejectedAnswers.length > 0;

  return (
    <div className="flex flex-col gap-sm border-t border-border pt-sm">
      {hasAnswerSource ? (
        <div className="flex flex-col gap-xs">
          <span className="text-xs text-muted">Cevap olarak ekle ve şikâyeti sonuçlandır:</span>
          <div className="flex flex-wrap gap-sm">
            {typedAnswer !== null ? (
              <button
                type="button"
                aria-disabled={pending}
                onClick={() => resolve("add-answer", { source: "typed" })}
                className={`${BUTTON_CLASS} border-success text-success`}
              >
                “{typedAnswer}” (oyuncunun yazdığı)
              </button>
            ) : null}

            {rejectedAnswers.map((rejected) => (
              <button
                key={rejected.normalizedAnswer}
                type="button"
                aria-disabled={pending}
                onClick={() =>
                  resolve("add-answer", {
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
          aria-disabled={pending}
          onClick={() => resolve("reject")}
          className={`${BUTTON_CLASS} border-danger text-danger`}
        >
          Reddet
        </button>

        <button
          type="button"
          aria-disabled={pending}
          onClick={() => resolve("pull", { status: "quarantined" })}
          className={`${BUTTON_CLASS} border-border`}
        >
          Soruyu karantinaya al
        </button>

        <button
          type="button"
          aria-disabled={pending}
          onClick={() => resolve("pull", { status: "retired" })}
          className={`${BUTTON_CLASS} border-border`}
        >
          Soruyu emekli et
        </button>
      </div>

      <p className="text-xs text-muted">
        Soruyu çekmek, bu sorunun bekleyen {pendingCount} şikâyetinin hepsini sonuçlandırır.
      </p>

      {message ? (
        <p role="status" className={`text-sm ${message.kind === "error" ? "text-danger" : ""}`}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
