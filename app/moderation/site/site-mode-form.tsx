"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { postJson } from "../../../lib/post-json";
import { isSiteMode, SITE_MODES, type SiteMode } from "../../../lib/site-mode-values";
import { SITE_MODE_OPTIONS } from "./site-mode-view";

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

/** Three mode buttons styled as selection rows; activation saves immediately. */
export function SiteModeForm({ current }: { current: SiteMode }) {
  const router = useRouter();
  const [sending, setSending] = useState<SiteMode | null>(null);
  const [failed, setFailed] = useState(false);

  async function choose(mode: SiteMode) {
    if (sending || mode === current) return;
    setSending(mode);
    setFailed(false);
    const result = await postJson("/api/moderation/site-mode", { mode }, (json) =>
      json && typeof json === "object" && isSiteMode((json as { mode?: unknown }).mode) ? json : null,
    );
    setSending(null);
    if (result.ok) router.refresh();
    else setFailed(true);
  }

  const busy = sending !== null;

  return (
    <div className="flex w-full flex-col items-start gap-6">
      <fieldset
        aria-describedby={failed ? "site-mode-error" : undefined}
        className="w-full border-0 p-0"
      >
        <legend className="sr-only">Site modunu seç</legend>
        <div className="flex w-full flex-col divide-y divide-line border-y border-line">
          {SITE_MODES.map((mode) => {
            const option = SITE_MODE_OPTIONS[mode];
            const checked = mode === current;
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={checked}
                aria-disabled={busy}
                onClick={() => void choose(mode)}
                className={`flex min-h-[76px] w-full cursor-pointer items-center gap-4 py-5 text-left transition-opacity sm:gap-5 ${
                  busy ? "opacity-60" : ""
                }`}
              >
                <span aria-hidden="true" className="brand-radio shrink-0" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-[18px] font-bold leading-snug text-ink lg:text-[20px]">
                    {option.title}
                    {sending === mode ? (
                      <span className="ml-2 text-[14px] font-medium text-quiet">
                        Kaydediliyor…
                      </span>
                    ) : null}
                  </span>
                  <span className="text-[15px] leading-[1.4] text-quiet">
                    {option.description}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <p className="text-[15px] text-quiet">
        Değişiklik hemen geçerli olur. Süren oyunlar tamamlanabilir.
      </p>

      {failed ? (
        <p
          id="site-mode-error"
          role="alert"
          className="flex items-center gap-2 text-[15px] font-bold text-error"
        >
          <AlertIcon />
          <span>Mod değiştirilemedi. Yeniden dene.</span>
        </p>
      ) : null}
    </div>
  );
}
