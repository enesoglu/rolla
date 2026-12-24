import "@fontsource-variable/onest";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { THEME_INIT_SCRIPT } from "../lib/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "rolla",
  description: "Türkçe pasaparola oyunu",
};

// Android Chrome: shrink the page when the keyboard opens so the game screen is not covered.
export const viewport: Viewport = { interactiveWidget: "resizes-content" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="tr" data-app="rolla" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="bg-paper text-ink antialiased">{children}</body>
    </html>
  );
}
