import type { Metadata, Viewport } from "next";
import { Sofia_Sans, Sofia_Sans_Condensed } from "next/font/google";
import type { ReactNode } from "react";

import "./globals.css";

const sofiaSans = Sofia_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "600", "700"],
  variable: "--font-sofia-sans",
  display: "swap",
});

const sofiaSansCondensed = Sofia_Sans_Condensed({
  subsets: ["latin", "latin-ext"],
  weight: ["600", "700"],
  variable: "--font-sofia-condensed",
  display: "swap",
});

export const metadata: Metadata = {
  title: "rolla",
  description: "Türkçe pasaparola oyunu",
};

// Android Chrome: shrink the page when the keyboard opens so the game screen is not covered.
export const viewport: Viewport = { interactiveWidget: "resizes-content" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="tr" className={`${sofiaSans.variable} ${sofiaSansCondensed.variable}`}>
      <body>{children}</body>
    </html>
  );
}
