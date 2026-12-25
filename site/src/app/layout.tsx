import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import { JsonLd } from "@/components/JsonLd";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  themeColor: "#ffffff",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://clouddeck.dakshraman.in"),
  title: {
    default: "CloudDeck — Free, Open-Source Hosting Panel",
    template: "%s | CloudDeck",
  },
  description:
    "CloudDeck is a free, open-source hosting panel for websites, databases, and email on Linux, with local development on macOS and Windows.",
  applicationName: "CloudDeck",
  authors: [{ name: "Daksh Raman", url: "https://github.com/dakshraman" }],
  creator: "Daksh Raman",
  publisher: "CloudDeck",
  category: "DeveloperApplication",
  keywords: [
    "free hosting panel",
    "open-source hosting panel",
    "Linux control panel",
    "self-hosted control panel",
    "LEMP stack manager",
    "multi-PHP control panel",
    "PowerDNS manager",
    "local development suite",
    "WSL 2 local LEMP",
    "macOS local LEMP",
  ],
  alternates: {
    canonical: "https://clouddeck.dakshraman.in",
    types: {
      "text/plain": [
        { url: "/llms.txt", title: "CloudDeck LLM Context" },
        { url: "/llms-full.txt", title: "CloudDeck Full LLM Documentation" },
      ],
      "text/markdown": [
        { url: "/pricing.md", title: "CloudDeck Pricing & Cost Analysis" },
        { url: "/AGENTS.md", title: "CloudDeck AI Agent Integration Guide" },
      ],
    },
  },
  manifest: "/site.webmanifest",
  icons: {
    icon: [{ url: "/assets/favicon.svg", type: "image/svg+xml" }, { url: "/assets/clouddeck-192.png", sizes: "192x192", type: "image/png" }],
    apple: [
      { url: "/assets/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
  openGraph: {
    title: "CloudDeck — Free, Open-Source Hosting Panel",
    description:
      "Free, open-source hosting panel for websites, databases, and email on Linux, with local development on macOS and Windows.",
    url: "https://clouddeck.dakshraman.in",
    siteName: "CloudDeck",
    images: [
      {
        url: "/assets/og.png",
        width: 1200,
        height: 630,
        alt: "CloudDeck free open-source hosting panel",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "CloudDeck — Free, Open-Source Hosting Panel",
    description:
      "Free, open-source hosting panel for websites, databases, and email on Linux, with local development on macOS and Windows.",
    images: ["/assets/og.png"],
    creator: "@dakshraman",
  },
  robots: {
    index: true,
    follow: true,
    nocache: false,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${plusJakartaSans.variable} ${jetbrainsMono.variable}`}
    >
      <head>
        <JsonLd />
        <link rel="help" href="/llms.txt" title="LLM Context" />
      </head>
      <body className="min-h-screen bg-white font-sans text-[#111113] antialiased selection:bg-[#FF6B3D]/15">
        {children}
      </body>
    </html>
  );
}
