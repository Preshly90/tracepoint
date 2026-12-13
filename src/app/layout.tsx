import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import "@solana/wallet-adapter-react-ui/styles.css";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { WalletProvider } from "@/components/WalletProvider";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "TRACEPOINT — On-chain Market Forensics & Intelligence",
  description:
    "Paste a Solana token address or ticker and get a sourced due-diligence memo: live market data, holder and liquidity signals, and evidence you can verify. Built for the Long Tail hackathon (Analytics, Data & Media track).",
  metadataBase: new URL("https://tracepoint.vercel.app"),
  openGraph: {
    title: "TRACEPOINT — On-chain Market Forensics & Intelligence",
    description:
      "Token due diligence, sourced and verifiable. Search a Solana token, investigate the evidence, verify every claim.",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-ink-950 text-mist-100">
        <WalletProvider>
          <SiteNav />
          <main className="flex flex-1 flex-col">{children}</main>
          <SiteFooter />
        </WalletProvider>
      </body>
    </html>
  );
}
