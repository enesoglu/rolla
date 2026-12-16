import type { Ref } from "react";
import Link from "next/link";

import type { Verdict } from "../../lib/review-queue";
import { REVOKED_MEMBER_MESSAGE, type ReviewQuestionPayload } from "../../lib/submit-review";
import type { ReviewPhase } from "./review-flow";
import { TOUCH_TARGET_CLASS } from "../play/touch-target";

/**
 * Small cobalt plates for the answer. Plates are visual-only: screen readers
 * do not spell letter by letter, they hear the answer as a single word from
 * `Cevap: …`. Long answers wrap (flex-wrap); spaces render as a spacer.
 */
function AnswerPlates({ answer }: { answer: string }) {
  return (
    <div aria-hidden="true" className="flex flex-wrap gap-xs">
      {[...answer].map((char, index) =>
        char === " " ? (
          <span key={index} className="w-3 shrink-0" />
        ) : (
          <span key={index} className="plate plate--current h-9 w-9">
            <span className="plate-letter relative z-10">{char.toLocaleUpperCase("tr-TR")}</span>
          </span>
        ),
      )}
    </div>
  );
}

const VERDICT_BUTTONS: ReadonlyArray<{
  verdict: Verdict;
  label: string;
  className: string;
}> = [
  {
    verdict: "sound",
    label: "Doğru",
    className: "bg-cobalt text-enamel",
  },
  {
    verdict: "broken",
    label: "Hatalı",
    className: "bg-red text-enamel",
  },
  {
    verdict: "unsure",
    label: "Emin değilim",
    className: "bg-surface text-foreground",
  },
];

function headingClasses(extra: string): string {
  return `font-display text-3xl font-bold leading-tight sm:text-4xl ${extra}`;
}

export type ReviewScreenProps = {
  phase: ReviewPhase;
  question?: ReviewQuestionPayload;
  judgedToday: number;
  /**
   * Verdict was saved, but the next question failed to load: the question stays
   * on screen marked "saved", and the only action is GET via "Sıradaki soru".
   */
  saved?: boolean;
  /** Buttons are aria-disabled (not native disabled) while verdict/GET is in flight. */
  busy?: boolean;
  /** Short message if the last verdict request failed; question stays on screen. */
  failure?: string | null;
  /** Focus returns to the heading when a new question arrives or the queue empties. */
  headingRef?: Ref<HTMLHeadingElement>;
  /**
   * "Sıradaki soru" button: when the saved indicator removes the verdict buttons,
   * the currently focused button disappears — focus moves here.
   */
  nextButtonRef?: Ref<HTMLButtonElement>;
  onVerdict?: (verdict: Verdict) => void;
  /** "Sıradaki soru": fetches the queue only, does not submit a verdict. */
  onNext?: () => void;
  onRetry?: () => void;
};

/** "Bugün N soruya baktın" — shown on every question without exception. */
function judgedTodayLine(judgedToday: number): string {
  return `Bugün ${judgedToday} soruya baktın`;
}

function handle(buttonAction: (() => void) | undefined, busy: boolean): () => void {
  return () => {
    if (busy || !buttonAction) return;
    buttonAction();
  };
}

/**
 * "Sözlük kontrolü" screen (Figma: Phone / Review). Hook-free; can be called as
 * a plain function and its element tree inspected directly in tests.
 * No timer, no score: the member only checks clue–answer fit.
 */
export function ReviewScreen({
  phase,
  question,
  judgedToday,
  saved = false,
  busy = false,
  failure,
  headingRef,
  nextButtonRef,
  onVerdict,
  onNext,
  onRetry,
}: ReviewScreenProps) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-text flex-col items-start gap-lg px-md py-lg sm:p-lg">
      {phase === "error" ? (
        <div className="flex w-full flex-col items-start gap-md pt-md sm:pt-xl">
          <h1 ref={headingRef} tabIndex={-1} className={headingClasses(TOUCH_TARGET_CLASS)}>
            Sorular gelmedi
          </h1>
          <p className="text-base leading-relaxed text-foreground">
            Bağlantını kontrol edip yeniden dene.
          </p>
          <button
            type="button"
            onClick={handle(onRetry, busy)}
            aria-disabled={busy}
            className={`inline-flex w-full cursor-pointer items-center justify-center rounded-plate border border-border bg-cobalt px-lg py-sm font-semibold text-enamel aria-disabled:opacity-40 sm:w-auto ${TOUCH_TARGET_CLASS}`}
          >
            Yeniden dene
          </button>
        </div>
      ) : phase === "revoked" ? (
        <div className="flex w-full flex-col items-start gap-md pt-md sm:pt-xl">
          {/* Same sentence as the endpoint's 403 body: decision copy lives in one place. */}
          <h1 ref={headingRef} tabIndex={-1} className={headingClasses(TOUCH_TARGET_CLASS)}>
            {REVOKED_MEMBER_MESSAGE}
          </h1>
          {/* Avoid a dead end: playing remains open. */}
          <Link
            href="/"
            className={`inline-flex items-center font-semibold text-accent underline underline-offset-4 ${TOUCH_TARGET_CLASS}`}
          >
            Ana sayfa
          </Link>
        </div>
      ) : phase === "empty" ? (
        <div className="flex w-full flex-col items-start gap-md pt-md sm:pt-xl">
          <h1 ref={headingRef} tabIndex={-1} className={headingClasses(TOUCH_TARGET_CLASS)}>
            Şimdilik bakacak soru kalmadı
          </h1>
          <p className="text-base leading-relaxed text-foreground">
            Bir oyun daha bitirince yenileri gelir.
          </p>
          <div className="flex flex-wrap items-center gap-md pt-xs">
            <Link
              href="/play"
              className={`inline-flex items-center justify-center rounded-plate border border-border bg-cobalt px-lg py-sm font-semibold text-enamel ${TOUCH_TARGET_CLASS}`}
            >
              Oyna
            </Link>
          </div>
        </div>
      ) : (
        <div className="flex w-full flex-col items-start gap-md pt-md sm:pt-xl">
          <h1 ref={headingRef} tabIndex={-1} className={headingClasses(TOUCH_TARGET_CLASS)}>
            Bu tanım doğru mu?
          </h1>

          {phase === "loading" ? (
            <p className="text-base leading-relaxed text-muted">Sorular yükleniyor</p>
          ) : question ? (
            <>
              <p className="text-sm text-muted">{judgedTodayLine(judgedToday)}</p>

              {/* Plates are decorative: screen readers hear the answer as a single word below. */}
              {question.answer ? (
                <>
                  {AnswerPlates({ answer: question.answer })}
                  <p className="sr-only">Cevap: {question.answer}</p>
                </>
              ) : null}

              <p className="text-base leading-relaxed text-foreground">{question.clue}</p>

              {saved ? (
                <>
                  {/*
                    Verdict is on the server; the next question failed to arrive.
                    Only GET is offered: resending the verdict would be misleading
                    since it is already saved on the server.
                  */}
                  <p role="status" className="text-sm text-muted">
                    Hüküm kaydedildi.
                  </p>
                  <div className="flex w-full flex-col gap-sm pt-xs">
                    <button
                      type="button"
                      ref={nextButtonRef}
                      onClick={handle(onNext, busy)}
                      aria-disabled={busy}
                      className={`inline-flex w-full cursor-pointer items-center justify-center rounded-plate border border-border bg-cobalt px-lg py-sm font-semibold text-enamel aria-disabled:opacity-40 ${TOUCH_TARGET_CLASS}`}
                    >
                      Sıradaki soru
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {failure ? (
                    <p role="alert" className="text-sm text-danger">
                      {failure}
                    </p>
                  ) : null}

                  <div className="flex w-full flex-col gap-sm pt-xs">
                    {VERDICT_BUTTONS.map(({ verdict, label, className }) => (
                      <button
                        key={verdict}
                        type="button"
                        onClick={handle(onVerdict ? () => onVerdict(verdict) : undefined, busy)}
                        // aria-disabled, not native disabled: does not swallow mouse
                        // events — leaves second tap to the single-flight lock.
                        aria-disabled={busy}
                        className={`inline-flex w-full cursor-pointer items-center justify-center rounded-plate border border-border px-lg py-sm font-semibold aria-disabled:opacity-40 ${className} ${TOUCH_TARGET_CLASS}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </>
          ) : null}
        </div>
      )}
    </main>
  );
}
