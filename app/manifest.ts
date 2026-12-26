import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return { id: "/", name: "LEGIT INTERIOR Project Control Hub", short_name: "Legit Hub", description: "Internal project management for LEGIT INTERIOR.", start_url: "/", scope: "/", display: "standalone", background_color: "#272727", theme_color: "#272727", lang: "en",
    icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" }, { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }],
    shortcuts: [{ name: "Projects", url: "/projects" }, { name: "Work items", url: "/work" }] };
}
