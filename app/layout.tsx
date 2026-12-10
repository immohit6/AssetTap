import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "AssetTap: Scan. Collect. Return.", template: "%s | AssetTap" },
  description: "Track shared phones, radios and keys across shifts in Australian hospitals and aged care.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#122b45" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-AU">
      <body className="min-h-screen font-sans">{children}</body>
    </html>
  );
}
