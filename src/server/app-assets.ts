import { fileURLToPath } from "node:url";
import { join } from "node:path";

/**
 * Home-screen icons referenced from the web-app manifest (M22). index.html links
 * the manifest and apple-touch-icon relatively (so Bun's and Vite's HTML
 * bundlers fingerprint them), but the icon URLs inside the manifest are not
 * rewritten by either bundler, so they are served from these fixed routes in
 * both dev and production.
 */
const directory = fileURLToPath(new URL("../app-icons/", import.meta.url));

const assets: Record<string, string> = {
  "/icon-192.png": "image/png",
  "/icon-512.png": "image/png",
  "/apple-touch-icon.png": "image/png",
};

export function appAssetRoutes(): Record<string, () => Response> {
  return Object.fromEntries(Object.entries(assets).map(([path, type]) => [
    path,
    () => new Response(Bun.file(join(directory, path.slice(1))), {
      headers: { "Content-Type": type, "Cache-Control": "public, max-age=86400" },
    }),
  ]));
}
