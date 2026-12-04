import type { MetadataRoute } from "next";

// Makes "Add to Home Screen" install CB POS as a standalone app — iPhones only
// deliver push notifications to an installed app.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "CB POS",
    short_name: "CB POS",
    description: "Chef and Beyond point of sale",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
