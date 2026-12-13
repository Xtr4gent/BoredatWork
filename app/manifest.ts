import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Bored@Work · Office tournaments",
    short_name: "Bored@Work",
    start_url: "/",
    display: "standalone",
    background_color: "#0d0d10",
    theme_color: "#0d0d10",
    icons: [192, 512].map((size) => ({
      src: "/bw-" + size + ".png",
      type: "image/png",
      sizes: size + "x" + size,
    })),
    shortcuts: [
      { name: "Vote", url: "/voting" },
      { name: "Hall of Fame", url: "/archive" },
    ],
  };
}
