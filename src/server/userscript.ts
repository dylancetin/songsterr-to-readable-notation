import { fileURLToPath } from "node:url";

/**
 * The "Read letter notes" Songsterr userscript (RF6), served with *this*
 * deployment's origin so an install from any host points back at that host:
 * the `SERVER_URL` literal is replaced with the request origin and
 * `@downloadURL` / `@updateURL` headers are added so userscript managers can
 * update it from the same place.
 */
export const USERSCRIPT_PATH = "/songsterr-note-line.user.js";
const defaultSource = fileURLToPath(new URL("../../scripts/songsterr-note-line.user.js", import.meta.url));

/** Rewrite the script source for `origin` (e.g. "https://notes.example"). */
export function personalizeUserscript(source: string, origin: string): string {
  const base = `${origin.replace(/\/+$/, "")}/`;
  const scriptUrl = `${base}${USERSCRIPT_PATH.slice(1)}`;
  let script = source.replace(/const SERVER_URL = "[^"]*";/, `const SERVER_URL = ${JSON.stringify(base)};`);
  script = script.replace(/^\/\/ @(?:downloadURL|updateURL)\b.*\n/gm, "");
  script = script.replace(/^(\/\/ ==\/UserScript==)/m, `// @downloadURL  ${scriptUrl}\n// @updateURL    ${scriptUrl}\n$1`);
  return script;
}

/** The request's public origin, honouring a reverse proxy's forwarded scheme/host. */
export function requestOrigin(request: Request): string {
  const url = new URL(request.url);
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const scheme = proto === "https" || proto === "http" ? proto : url.protocol.replace(":", "");
  const authority = host && /^[a-z0-9.-]+(?::\d+)?$/i.test(host) ? host : url.host;
  return `${scheme}://${authority}`;
}

export async function userscriptResponse(request: Request, sourcePath = defaultSource): Promise<Response> {
  const source = await Bun.file(sourcePath).text();
  return new Response(personalizeUserscript(source, requestOrigin(request)), {
    headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-cache" },
  });
}
