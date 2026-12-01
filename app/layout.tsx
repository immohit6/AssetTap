import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "AssetTap: Scan. Collect. Return.", template: "%s | AssetTap" },
  description: "Know who has the phone, radio or key, on every shift. Built for Australian aged care.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0f766e" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-AU">
      <body className="min-h-screen font-sans">{children}</body>
    </html>
  );
}
