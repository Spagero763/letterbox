import type { Metadata, Viewport } from "next";
import { Besley, Courier_Prime, Hanken_Grotesk } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const display = Besley({ subsets: ["latin"], style: ["normal", "italic"], variable: "--font-display", display: "swap" });
const text = Hanken_Grotesk({ subsets: ["latin"], variable: "--font-text", display: "swap" });
const mono = Courier_Prime({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: "Letterbox: a deposit address with no key",
  description:
    "A Stellar G address that forwards exchange payments into a passkey smart wallet. Nobody holds a key for it, and anyone can check that from the ledger.",
};

export const viewport: Viewport = { themeColor: "#E3ECF8", colorScheme: "light" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
