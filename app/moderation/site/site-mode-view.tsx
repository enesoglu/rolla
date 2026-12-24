import type { ReactNode } from "react";

import type { SiteMode, SiteModeState } from "../../../lib/site-mode";

export const SITE_MODE_HEADINGS: Record<SiteMode, string> = {
  open: "Site açık",
  login: "Site girişli",
  closed: "Site kapalı",
};

export const SITE_MODE_OPTIONS: Record<SiteMode, { title: string; description: string }> = {
  open: {
    title: "Açık",
    description: "Herkes oynayabilir, giriş gerekmez.",
  },
  login: {
    title: "Girişli",
    description: "Oynamak için Google ile giriş gerekir.",
  },
  closed: {
    title: "Kapalı",
    description: "Ziyaretçiler bakım ekranını görür. Moderatörler oynayabilir.",
  },
};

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

function formatWhen(date: Date): string {
  return date.toLocaleString("tr-TR", {
    timeZone: "Europe/Istanbul",
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export type SiteModeViewProps = {
  state: SiteModeState;
  /** Display name of the admin who changed it last, if a person did. */
  changedByName: string | null;
  /** The switch (a client component), passed in so this view stays hook-free. */
  form: ReactNode;
};

/** Current site mode, its last change, and the switch. Hook-free for tests. */
export function SiteModeView({ state, changedByName, form }: SiteModeViewProps) {
  const who = state.changedBy === null ? "Otomatik sigorta" : (changedByName ?? "Bir yönetici");
  const history =
    state.changedAt === null
      ? "Henüz değiştirilmedi; yeni veritabanı Girişli modda başlar."
      : `Son değişiklik: ${formatWhen(state.changedAt)} · ${who} · ${state.reason ?? ""}`;

  return (
    <section className="flex w-full flex-col items-start gap-7 lg:gap-9">
      <div className="flex flex-col items-start gap-3">
        <h1 className="text-[44px] font-extrabold leading-[1.04] tracking-[-0.03em] text-ink sm:text-[56px] lg:text-[88px]">
          {SITE_MODE_HEADINGS[state.mode]}
        </h1>
        <p className="text-[15px] text-quiet lg:text-[16px]">{history}</p>
        {state.source === "env" ? (
          <p role="alert" className="mt-1 flex items-center gap-2 text-[15px] font-bold text-error">
            <AlertIcon />
            <span>Sunucudaki ROLLA_SITE_MODE ayarı bu seçimi geçersiz kılıyor.</span>
          </p>
        ) : null}
      </div>
      {form}
    </section>
  );
}
