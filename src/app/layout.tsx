import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "./globals.css";
import { AppHeader } from "@/components/shell/AppHeader";

export const metadata: Metadata = {
  title: "SDR Workbench",
  description: "Formic outbound calling workbench — who to call next, how to reach them, and what to say.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#ffffff",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a href="#main" className="sr-only skip-link">
          Skip to content
        </a>
        <AppHeader />
        <div id="main">{children}</div>
      </body>
    </html>
  );
}
