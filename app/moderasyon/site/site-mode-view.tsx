import type { ReactNode } from "react";

import type { SiteMode, SiteModeState } from "../../../lib/site-mode";

export const SITE_MODE_LABELS: Record<SiteMode, string> = {
  open: "Açık: misafirler oynayabilir",
  login: "Girişli: oynamak için giriş gerekli",
  closed: "Kapalı: bakım ekranı",
};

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
    <section className="flex w-full flex-col items-start gap-md">
      <h2 className="text-3xl leading-tight">Site modu</h2>
      <p className="text-lg font-bold">{SITE_MODE_LABELS[state.mode]}</p>
      <p className="text-sm text-muted">{history}</p>
      {state.source === "env" ? (
        <p className="font-bold text-danger">
          Sunucudaki ROLLA_SITE_MODE ayarı bu seçimi geçersiz kılıyor.
        </p>
      ) : null}
      {form}
    </section>
  );
}
