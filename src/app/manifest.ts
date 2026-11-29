import type { MetadataRoute } from "next";

/**
 * What a browser needs to install the system as an app. The icons are the red A on the
 * light gold checker background, the same as the tab and iPhone icons.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "נורת׳פילד פודס - מפעל",
    short_name: "נורת׳פילד פודס",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f1e9",
    theme_color: "#25221f",
    icons: [
      { src: "/app-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/app-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
