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
  themeColor: "#FAF9F6",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://clouddeck.dakshraman.in"),
  title: {
    default: "CloudDeck — Open-source hosting panel",
    template: "%s | CloudDeck",
  },
  description:
    "Host websites, databases and email on your own Linux server. Try CloudDeck locally on macOS and Windows.",
  applicationName: "CloudDeck",
  authors: [{ name: "Daksh Raman", url: "https://github.com/dakshraman" }],
  creator: "Daksh Raman",
  publisher: "CloudDeck",
  category: "DeveloperApplication",
  keywords: [
    "cPanel alternative",
    "AI server control panel",
    "AI coding agents hosting",
    "Claude Code control panel",
    "Ollama local LLM server",
    "autonomous site doctor auto fix",
    "Linux control panel",
    "open source web hosting panel",
    "free cPanel alternative",
    "lightweight server panel",
    "self-hosted control panel",
    "LEMP stack manager",
    "Next.js web panel",
    "PowerDNS manager",
    "multi-PHP control panel",
    "visual cron job manager",
    "PHP extensions manager",
    "aaPanel alternative",
    "CyberPanel alternative",
    "Coolify alternative",
    "VPS management panel",
    "WSL 2 local LEMP",
    "macOS local LEMP development",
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
    title: "CloudDeck — Open-source hosting panel",
    description:
      "Manage websites, databases and email on your own server with CloudDeck.",
    url: "https://clouddeck.dakshraman.in",
    siteName: "CloudDeck",
    images: [
      {
        url: "/assets/og.png",
        width: 1200,
        height: 630,
        alt: "CloudDeck hosting panel",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "CloudDeck — Open-source hosting panel",
    description:
      "Manage websites, databases and email on your own server with CloudDeck.",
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
        <link
          rel="alternate"
          type="text/plain"
          href="/llms-full.txt"
          title="Full LLM Documentation"
        />
        <link
          rel="alternate"
          type="text/markdown"
          href="/pricing.md"
          title="CloudDeck Pricing"
        />
        <link
          rel="alternate"
          type="text/markdown"
          href="/AGENTS.md"
          title="CloudDeck AI Agent Guide"
        />
      </head>
      <body className="min-h-screen bg-[#FAF9F6] font-sans text-[#15332f] antialiased selection:bg-[#0F766E]/15">
        {children}
      </body>
    </html>
  );
}
