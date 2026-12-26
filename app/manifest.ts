import type { MetadataRoute } from "next";
import { getCompany } from "@/lib/queries";
export const dynamic = "force-dynamic";
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const c = await getCompany().catch(() => null), product = c?.product ?? "Project Control Hub";
  return { id: "/", name: c ? `${c.name} ${product}` : product, short_name: c ? `${c.name.split(" ")[0]} Hub` : "Project Hub", description: "Internal project management.", start_url: "/", scope: "/", display: "standalone", background_color: "#1f1e1d", theme_color: "#1f1e1d", lang: "en",
    icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" }, { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }],
    shortcuts: [{ name: "Projects", url: "/projects" }, { name: "Work items", url: "/work" }] };
}
