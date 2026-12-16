"use client";

import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { fetchReviewQuestion, submitReview } from "../../lib/submit-review";
import {
  INITIAL_KONTROL_STATE,
  type KontrolState,
} from "./kontrol-flow";
import { createKontrolWiring } from "./kontrol-wiring";
import { KontrolScreen } from "./kontrol-screen";

/**
 * Kontrol ekranının istemci tarafı: state, odak ve çizim. Tüm bağlantı
 * mantığı hook içermeyen fabrikada (kontrol-wiring.ts → kontrol-flow.ts);
 * bu bileşen yalnız state'i, render etkisini ve çizimi taşır (bkz.
 * app/play/play-client.tsx — aynı ayrım).
 */
export default function KontrolClient() {
  const router = useRouter();
  const [state, setState] = useState<KontrolState>(INITIAL_KONTROL_STATE);
  const [busy, setBusy] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nextButtonRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);

  const [wiring] = useState(() =>
    createKontrolWiring({
      fetchQueue: fetchReviewQuestion,
      submit: submitReview,
      isMounted: () => mountedRef.current,
      onUnauthorized: () => router.replace("/giris"),
      onBusyChange: setBusy,
      setState,
    }),
  );

  useLayoutEffect(() => {
    mountedRef.current = true;
    void wiring.load();
    return () => {
      mountedRef.current = false;
    };
  }, [wiring]);

  // Odak: yeni soru ya da yeni aşamayla başlığa; kaydedildi işareti hüküm
  // düğmelerini kaldırınca "Sıradaki soru" düğmesine. Karar wiring'de
  // (syncFocus); burada yalnız render etkisi uygular. Eski bir çizimin olayı
  // eski soruya bağlıdır: onVerdict GÖRÜLEN sorunun kimliğini taşır, akış
  // uyuşmayan hüküm isteğini hiç atmaz.
  useEffect(() => {
    wiring.syncFocus(state, {
      heading: () => headingRef.current?.focus(),
      nextQuestionButton: () => nextButtonRef.current?.focus(),
    });
  }, [state, wiring]);

  return (
    <KontrolScreen
      phase={state.phase}
      question={state.question ?? undefined}
      judgedToday={state.judgedToday}
      saved={state.saved}
      busy={busy}
      failure={state.failure}
      headingRef={headingRef}
      nextButtonRef={nextButtonRef}
      onVerdict={wiring.verdictHandler(state.question?.questionId ?? null)}
      onRetry={() => void wiring.load()}
      onNext={() => void wiring.load()}
    />
  );
}
