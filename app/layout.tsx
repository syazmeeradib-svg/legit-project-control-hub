import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/hanken-grotesk/wght.css";
import "@fontsource-variable/oswald/wght.css";
import "./globals.css";
import "../styles/costs.css";
import "../styles/site.css";
import "../styles/command.css";
import "../styles/sales.css";
import "../styles/reports.css";
import { ServiceWorker } from "@/components/service-worker";

export const metadata: Metadata = {
  title: { default: "Project Control Hub", template: "%s | Project Control Hub" }, description: "Internal project management.", robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "Project Hub", statusBarStyle: "black-translucent" }, icons: { apple: "/icons/apple-touch-icon.png" },
};
export const viewport: Viewport = { themeColor: "#1f1e1d", viewportFit: "cover" };
export default function Root({ children }: { children: ReactNode }) { return <html lang="en"><body>{children}<ServiceWorker /></body></html>; }
