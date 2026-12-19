import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Geist_Mono, Space_Grotesk } from "next/font/google";
import { THEMES } from "@/lib/themes";
import { Toaster } from "@/components/ui/toaster";
import "./globals.css";

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "CloudDeck",
  description: "A modern hosting control panel for sites, SSL, and server operations.",
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/clouddeck-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [
      { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
};

const themeIds = JSON.stringify(THEMES.map((theme) => theme.id));

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      data-theme="daylight"
      className={`${spaceGrotesk.variable} ${geistMono.variable}`}
      suppressHydrationWarning
    >
      <body className="min-h-screen bg-background font-sans text-foreground antialiased">
        <script
          // Applies stored appearance preferences before first paint.
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem("clouddeck.theme");if(t==="clouddeck"){t="daylight";localStorage.setItem("clouddeck.theme","daylight")}var current=(${themeIds}.indexOf(t)>-1)?t:"daylight";document.documentElement.dataset.theme=current;if(current==="daylight"){document.documentElement.classList.remove("dark")}else{document.documentElement.classList.add("dark")}if(localStorage.getItem("clouddeck.reduce-motion")==="true"){document.documentElement.dataset.reduceMotion="true"}}catch(e){}`,
          }}
        />
        {children}
        <Toaster />
      </body>
    </html>
  );
}
