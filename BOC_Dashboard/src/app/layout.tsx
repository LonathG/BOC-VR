import type { Metadata } from "next";
import { Geist, Geist_Mono, Noto_Sans_Sinhala, Noto_Sans_Tamil } from "next/font/google";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
// Transcripts can be in Sinhala or Tamil.
const sinhala = Noto_Sans_Sinhala({ variable: "--font-sinhala", subsets: ["sinhala"], weight: ["400", "500", "600"] });
const tamil = Noto_Sans_Tamil({ variable: "--font-tamil", subsets: ["tamil"], weight: ["400", "500", "600"] });

export const metadata: Metadata = {
  title: { default: "BOC VR Training", template: "%s · BOC VR Training" },
  description: "Employee training and assessment platform",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} ${sinhala.variable} ${tamil.variable} h-full`}>
      <body className="min-h-full bg-canvas text-ink text-[14px] leading-relaxed">{children}</body>
    </html>
  );
}
