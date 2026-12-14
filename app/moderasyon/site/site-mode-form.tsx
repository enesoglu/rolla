"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { postJson } from "../../../lib/post-json";
import { isSiteMode, SITE_MODES, type SiteMode } from "../../../lib/site-mode-values";
import { TOUCH_TARGET_CLASS } from "../../play/touch-target";
import { SITE_MODE_LABELS } from "./site-mode-view";

/** Three buttons, one per mode; the current one is pressed. */
export function SiteModeForm({ current }: { current: SiteMode }) {
  const router = useRouter();
  const [sending, setSending] = useState<SiteMode | null>(null);
  const [failed, setFailed] = useState(false);

  async function choose(mode: SiteMode) {
    if (sending || mode === current) return;
    setSending(mode);
    setFailed(false);
    const result = await postJson("/api/moderasyon/site-mode", { mode }, (json) =>
      json && typeof json === "object" && isSiteMode((json as { mode?: unknown }).mode) ? json : null,
    );
    setSending(null);
    if (result.ok) router.refresh();
    else setFailed(true);
  }

  return (
    <div className="flex flex-col items-start gap-sm">
      <div className="flex flex-wrap gap-sm" role="group" aria-label="Site modunu seç">
        {SITE_MODES.map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={mode === current}
            aria-disabled={sending !== null}
            onClick={() => void choose(mode)}
            className={`inline-flex cursor-pointer items-center justify-center rounded-plate border border-border px-md py-sm font-semibold aria-disabled:opacity-40 aria-pressed:bg-cobalt aria-pressed:text-enamel ${TOUCH_TARGET_CLASS}`}
          >
            {sending === mode ? "Kaydediliyor…" : SITE_MODE_LABELS[mode]}
          </button>
        ))}
      </div>
      {failed ? (
        <p role="alert" className="text-sm font-bold text-danger">
          Mod değiştirilemedi. Yeniden dene.
        </p>
      ) : null}
    </div>
  );
}
