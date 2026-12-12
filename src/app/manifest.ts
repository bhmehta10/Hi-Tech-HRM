import type { MetadataRoute } from "next";

// Makes the portal installable as a phone app ("Install app" / "Add to Home Screen").
// Served at /manifest.webmanifest without sign-in (see middleware.ts).
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Hi-Tech HRM",
    short_name: "Hi-Tech HRM",
    description: "Attendance, phone punch, leave and salary slips for Hi-Tech Chemicals staff.",
    start_url: "/?source=app",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    // Android shows the red icon on a red background while the app starts.
    background_color: "#d71e25",
    theme_color: "#ffffff",
    categories: ["business", "productivity"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Long-press the app icon to jump straight to these.
    shortcuts: [
      { name: "My attendance", short_name: "Attendance", url: "/attendance", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Apply for leave", short_name: "Leave", url: "/leave", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Salary slips", short_name: "Salary", url: "/salary", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
