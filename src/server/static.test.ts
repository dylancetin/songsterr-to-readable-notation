import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { productionRoutes } from "./static";

let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "note-line-static-"));
  await mkdir(join(directory, "assets"));
  await Bun.write(join(directory, "index.html"), "<h1>Built frontend</h1>");
  await Bun.write(join(directory, "assets/app-abc123.js"), "console.log('built');");
  await Bun.write(join(directory, "private.txt"), "not a public asset");
});
afterAll(async () => { await rm(directory, { recursive: true, force: true }); });

describe("production frontend", () => {
  test("serves built HTML and immutable assets, but no arbitrary files", async () => {
    const routes = await productionRoutes(directory);
    expect(Object.keys(routes).sort()).toEqual(["/", "/assets/app-abc123.js"]);
    expect(await routes["/"]!.text()).toBe("<h1>Built frontend</h1>");
    expect(routes["/"]!.headers.get("Cache-Control")).toBe("no-cache");
    expect(routes["/"]!.headers.get("Content-Type")).toContain("text/html");
    const asset = routes["/assets/app-abc123.js"]!;
    expect(await asset.text()).toBe("console.log('built');");
    expect(asset.headers.get("Cache-Control")).toContain("immutable");
    expect(asset.headers.get("Content-Type")).toContain("javascript");
  });

  test("explains how to build when dist is missing", async () => {
    await expect(productionRoutes(join(directory, "missing"))).rejects.toThrow("bun run prod");
  });
});

describe("userscript", () => {
  test("is served with the request origin, update URLs and a new-tab link — never a private host", async () => {
    const { userscriptResponse } = await import("./userscript");
    const response = await userscriptResponse(new Request("https://notes.example/songsterr-note-line.user.js"));
    const script = await response.text();
    expect(response.headers.get("Content-Type")).toContain("javascript");
    expect(script).toContain('const SERVER_URL = "https://notes.example/";');
    expect(script).toContain("// @downloadURL  https://notes.example/songsterr-note-line.user.js");
    expect(script).toContain("// @updateURL    https://notes.example/songsterr-note-line.user.js");
    expect(script.indexOf("@updateURL")).toBeLessThan(script.indexOf("==/UserScript=="));
    expect(script).toContain('button.target = "_blank"');
    expect(script).toContain('button.rel = "noreferrer"');
    expect(script).not.toContain("beelinkk");
    expect(script).not.toContain("localhost");
  });

  test("honours a reverse proxy's forwarded scheme and host", async () => {
    const { requestOrigin, personalizeUserscript } = await import("./userscript");
    const request = new Request("http://127.0.0.1:4813/songsterr-note-line.user.js", {
      headers: { "x-forwarded-proto": "https", "x-forwarded-host": "music.example.org" },
    });
    expect(requestOrigin(request)).toBe("https://music.example.org");
    expect(requestOrigin(new Request("http://127.0.0.1:4813/x", { headers: { "x-forwarded-host": "bad host/<x>" } }))).toBe("http://127.0.0.1:4813");
    // Idempotent: personalising twice doesn't duplicate headers.
    const source = '// ==UserScript==\n// @name x\n// ==/UserScript==\nconst SERVER_URL = "http://a/";\n';
    const twice = personalizeUserscript(personalizeUserscript(source, "https://b.example"), "https://c.example");
    expect(twice.match(/@updateURL/g)).toHaveLength(1);
    expect(twice).toContain('const SERVER_URL = "https://c.example/";');
  });
});
