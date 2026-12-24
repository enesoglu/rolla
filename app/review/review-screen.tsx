import type { CSSProperties, Ref } from "react";
import Link from "next/link";

import type { Verdict } from "../../lib/review-queue";
import type { Locale } from "../../lib/texts";
import { REVOKED_MEMBER_MESSAGE, type ReviewQuestionPayload } from "../../lib/submit-review";
import { AppHeader } from "../app-header";
import { StaticPlate } from "../play/plate";
import { TOUCH_TARGET_CLASS } from "../play/touch-target";
import { INK_LINK_CLASS, PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from "../ui-classes";
import type { ReviewPhase } from "./review-flow";

const ANSWER_PLATE_STYLE = { "--plate-size": "96px" } as CSSProperties;

/**
 * Idle enamel plates for the answer. Plates are
 * visual-only: screen readers do not spell letter by letter, they hear the
 * answer as a single word from `Cevap: …`. Long answers wrap (`flex-wrap`);
 * spaces render as a spacer.
 */
function AnswerPlates({ answer, locale }: { answer: string; locale: Locale }) {
  return (
    <div aria-hidden="true" className="mt-8 flex flex-wrap gap-2 lg:mt-16 lg:gap-2.5">
      {[...answer].map((char, index) =>
        char === " " ? (
          <span key={index} className="w-4 shrink-0" />
        ) : (
          StaticPlate({
            plateKey: `answer-${index}`,
            letter: char,
            locale,
            state: "idle",
            style: ANSWER_PLATE_STYLE,
            className:
              "h-14 w-14 text-[26px] sm:h-16 sm:w-16 sm:text-[30px] lg:h-24 lg:w-24 lg:text-[44px]",
          })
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
    className: `${PRIMARY_BUTTON_CLASS} h-[60px] w-full text-[17px] sm:w-auto sm:min-w-[176px]`,
  },
  {
    verdict: "broken",
    label: "Hatalı",
    className: `${SECONDARY_BUTTON_CLASS} h-[60px] w-full text-[17px] sm:w-auto sm:min-w-[176px]`,
  },
  {
    verdict: "unsure",
    label: "Emin değilim",
    className: `${SECONDARY_BUTTON_CLASS} h-[60px] w-full text-[17px] sm:w-auto sm:min-w-[196px]`,
  },
];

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

function headingClasses(extra: string): string {
  return `text-[44px] font-extrabold leading-[1.06] tracking-[-0.03em] text-ink sm:text-[56px] lg:text-[72px] ${extra}`;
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

/** "Bugün N soruya baktın." — shown on every question without exception. */
function judgedTodayLine(judgedToday: number): string {
  return `Bugün ${judgedToday} soruya baktın.`;
}

function handle(buttonAction: (() => void) | undefined, busy: boolean): () => void {
  return () => {
    if (busy || !buttonAction) return;
    buttonAction();
  };
}

/**
 * Question review screen. Hook-free; can be
 * called as a plain function and its element tree inspected directly in tests.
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
    <div className="flex min-h-dvh flex-col bg-paper text-ink">
      <AppHeader />

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col items-start px-5 pb-12 pt-2 sm:px-8 lg:px-16 lg:pt-2">
        {phase === "error" ? (
          <div className="flex w-full max-w-text flex-col items-start gap-5 pt-4 lg:pt-8">
            <h1 ref={headingRef} tabIndex={-1} className={headingClasses(TOUCH_TARGET_CLASS)}>
              Sorular gelmedi
            </h1>
            <p className="text-[17px] leading-[1.45] text-quiet sm:text-[19px]">
              Bağlantını kontrol edip yeniden dene.
            </p>
            <button
              type="button"
              onClick={handle(onRetry, busy)}
              aria-disabled={busy}
              className={`${PRIMARY_BUTTON_CLASS} mt-2 h-[60px] w-full text-[17px] sm:w-auto sm:min-w-[200px]`}
            >
              Yeniden dene
            </button>
          </div>
        ) : phase === "revoked" ? (
          <div className="flex w-full max-w-text flex-col items-start gap-5 pt-4 lg:pt-8">
            {/* Same sentence as the endpoint's 403 body: decision copy lives in one place. */}
            <h1 ref={headingRef} tabIndex={-1} className={headingClasses(TOUCH_TARGET_CLASS)}>
              {REVOKED_MEMBER_MESSAGE}
            </h1>
            {/* Avoid a dead end: playing remains open. */}
            <Link href="/" className={`${INK_LINK_CLASS} text-accent-text`}>
              Ana sayfa
            </Link>
          </div>
        ) : phase === "empty" ? (
          <div className="flex w-full max-w-text flex-col items-start gap-5 pt-4 lg:pt-8">
            <h1 ref={headingRef} tabIndex={-1} className={headingClasses(TOUCH_TARGET_CLASS)}>
              Şimdilik bakacak soru kalmadı
            </h1>
            <p className="text-[17px] leading-[1.45] text-quiet sm:text-[19px]">
              Bir oyun daha bitirince yenileri gelir.
            </p>
            <div className="flex w-full flex-wrap items-center gap-3 pt-2 sm:w-auto">
              <Link
                href="/play"
                className={`${PRIMARY_BUTTON_CLASS} h-[60px] w-full text-[17px] sm:w-auto sm:min-w-[180px]`}
              >
                Oyna
              </Link>
            </div>
          </div>
        ) : (
          <div className="flex w-full flex-col items-start pt-2 lg:pt-0">
            <h1 ref={headingRef} tabIndex={-1} className={headingClasses(TOUCH_TARGET_CLASS)}>
              Bu tanım doğru mu?
            </h1>

            {phase === "loading" ? (
              <p className="mt-3 text-[16px] text-quiet">Sorular yükleniyor</p>
            ) : question ? (
              <>
                <p className="mt-3 text-[15px] tabular-nums text-quiet lg:text-[16px]">
                  {judgedTodayLine(judgedToday)}
                </p>

                {/* Plates are decorative: screen readers hear the answer as a single word below. */}
                {question.answer ? (
                  <>
                    {AnswerPlates({ answer: question.answer, locale: question.locale })}
                    <p className="sr-only">
                      Cevap: <span lang={question.locale}>{question.answer}</span>
                    </p>
                  </>
                ) : null}

                <p lang={question.locale} className="mt-6 max-w-[44ch] break-words text-[22px] font-medium leading-[1.35] text-ink sm:text-[26px] lg:mt-9 lg:text-[34px]">
                  {question.clue}
                </p>

                {saved ? (
                  <>
                    {/*
                      Verdict is on the server; the next question failed to arrive.
                      Only GET is offered: resending the verdict would be misleading
                      since it is already saved on the server.
                    */}
                    <p role="status" className="mt-8 text-[15px] text-quiet lg:mt-12">
                      Hüküm kaydedildi.
                    </p>
                    <div className="mt-4 flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
                      <button
                        type="button"
                        ref={nextButtonRef}
                        onClick={handle(onNext, busy)}
                        aria-disabled={busy}
                        className={`${PRIMARY_BUTTON_CLASS} h-[60px] w-full text-[17px] sm:w-auto sm:min-w-[200px]`}
                      >
                        Sıradaki soru
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    {failure ? (
                      <p
                        role="alert"
                        className="mt-6 flex items-center gap-2 text-[15px] font-medium text-error"
                      >
                        <AlertIcon />
                        <span>{failure}</span>
                      </p>
                    ) : null}

                    <div className="mt-10 flex w-full flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center lg:mt-24 lg:gap-3.5">
                      {VERDICT_BUTTONS.map(({ verdict, label, className }) => (
                        <button
                          key={verdict}
                          type="button"
                          onClick={handle(onVerdict ? () => onVerdict(verdict) : undefined, busy)}
                          // aria-disabled, not native disabled: does not swallow mouse
                          // events — leaves second tap to the single-flight lock.
                          aria-disabled={busy}
                          className={className}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <p className="mt-4 text-[14px] text-quiet">
                      Klavyeden D, H ve E ile de seçebilirsin.
                    </p>
                  </>
                )}
              </>
            ) : null}
          </div>
        )}
      </main>
    </div>
  );
}
