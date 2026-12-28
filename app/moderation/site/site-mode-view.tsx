import type { ReactNode } from "react";

import type { SiteMode, SiteModeState } from "../../../lib/site-mode";
import { AlertIcon } from "../icons";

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

/**
 * Ablative after a year, read aloud: 2026 "yirmi altı" → 'dan, 2027 "yirmi
 * yedi" → 'den, 2033 "otuz üç" → 'ten, 2040 "kırk" → 'tan. The ending follows
 * the last word of the year's Turkish spelling: vowel harmony picks a/e and
 * an unvoiced final consonant (f s t k ç ş h p) picks t.
 */
const YEAR_WORD_ENDINGS: Record<string, "dan" | "den" | "tan" | "ten"> = {
  bir: "den",
  iki: "den",
  üç: "ten",
  dört: "ten",
  beş: "ten",
  altı: "dan",
  yedi: "den",
  sekiz: "den",
  dokuz: "dan",
  on: "dan",
  yirmi: "den",
  otuz: "dan",
  kırk: "tan",
  elli: "den",
  altmış: "tan",
  yetmiş: "ten",
  seksen: "den",
  doksan: "dan",
  yüz: "den",
  bin: "den",
};

const UNITS = ["", "bir", "iki", "üç", "dört", "beş", "altı", "yedi", "sekiz", "dokuz"];
const TENS = ["", "on", "yirmi", "otuz", "kırk", "elli", "altmış", "yetmiş", "seksen", "doksan"];

/** Last word of a year's Turkish spelling: 2026 → "altı", 2040 → "kırk", 2000 → "bin". */
function yearLastWord(year: number): string | null {
  if (!Number.isInteger(year) || year <= 0) return null;
  if (year % 10 > 0) return UNITS[year % 10];
  const tens = Math.floor((year % 100) / 10);
  if (tens > 0) return TENS[tens];
  if (year % 1000 > 0) return "yüz";
  return "bin";
}

/** "2026'dan", "2027'den", "2033'ten", "2040'tan" — the case ending of a year. */
export function yearAblative(year: number): string {
  const ending = YEAR_WORD_ENDINGS[yearLastWord(year) ?? ""];
  return ending === undefined ? "'dan" : `'${ending}`;
}

const SINCE_FORMAT = new Intl.DateTimeFormat("tr-TR", {
  timeZone: "Europe/Istanbul",
  day: "numeric",
  month: "long",
  year: "numeric",
});

/** "12 Aralık 2026'dan beri." — how long the site has been in this mode. */
export function sinceLine(changedAt: Date): string {
  const parts = SINCE_FORMAT.formatToParts(changedAt);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value ?? "";
  const year = Number(part("year"));
  return `${part("day")} ${part("month")} ${part("year")}${yearAblative(year)} beri.`;
}

export type SiteModeViewProps = {
  state: SiteModeState;
  /** Display name of the admin who changed it last, if a person did. */
  changedByName: string | null;
  /** The switch (a client component), passed in so this view stays hook-free. */
  form: ReactNode;
};

/** Who changed the mode, under the since line: an admin, or the fuse with its reason. */
function whoChangedText(state: SiteModeState, changedByName: string | null): string | null {
  if (state.changedAt === null) return null;
  if (state.changedBy === null) {
    return state.reason === null ? "Otomatik sigorta" : `Otomatik sigorta · ${state.reason}`;
  }
  return changedByName ?? "Bir yönetici";
}

/** Current site mode, how long it has been so, and the switch. Hook-free for tests. */
export function SiteModeView({ state, changedByName, form }: SiteModeViewProps) {
  const since =
    state.changedAt === null
      ? "Henüz değiştirilmedi; yeni veritabanı Girişli modda başlar."
      : sinceLine(state.changedAt);
  const who = whoChangedText(state, changedByName);

  return (
    <section className="flex w-full flex-col items-start gap-7 lg:gap-9">
      <div className="flex flex-col items-start gap-3">
        <h1 className="text-[56px] font-extrabold leading-[1.04] tracking-[-0.03em] text-ink lg:text-[88px]">
          {SITE_MODE_HEADINGS[state.mode]}
        </h1>
        <p className="text-[16px] text-quiet">{since}</p>
        {who === null ? null : <p className="text-[16px] text-quiet">{who}</p>}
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
