import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileFor, serveStatic, type StaticServer } from "../../scripts/lib/static-server.ts";

let dir: string;
let site: string;
let server: StaticServer;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ac-static-"));
  site = join(dir, "site");
  await mkdir(join(site, "css"), { recursive: true });
  await writeFile(join(site, "index.html"), "<p>ذهبت الى المدرسه</p>");
  await writeFile(join(site, "css", "style.css"), "p{}");
  await writeFile(join(dir, "secret.txt"), "outside");
  server = await serveStatic(site);
});

afterAll(async () => {
  await server.close();
  await rm(dir, { recursive: true, force: true });
});

describe("fileFor", () => {
  it("maps paths inside the folder, with index.html for a folder", () => {
    expect(fileFor(site, "/")).toBe(join(site, "index.html"));
    expect(fileFor(site, "/css/style.css?x=1")).toBe(join(site, "css", "style.css"));
  });

  it("keeps ../ and %2e%2e/ inside the folder: the URL parser already removes them", () => {
    expect(fileFor(site, "/../secret.txt")).toBe(join(site, "secret.txt"));
    expect(fileFor(site, "/%2e%2e/secret.txt")).toBe(join(site, "secret.txt"));
  });

  it("never leaves the folder through an encoded backslash (a separator on Windows only)", () => {
    const file = fileFor(site, "/..%5c..%5csecret.txt");
    expect(file === undefined || file.startsWith(site + sep)).toBe(true);
  });

  it("refuses paths that leave the folder once decoded, and malformed ones", () => {
    for (const bad of ["/css/..%2f..%2fsecret.txt", "/..%2fsecret.txt", "/%00", "/%E0%A4%A"]) {
      expect(fileFor(site, bad), bad).toBeUndefined();
    }
  });
});

describe("serveStatic", () => {
  it("serves on 127.0.0.1 with the file's type", async () => {
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    const page = await fetch(server.url);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await page.text()).toBe("<p>ذهبت الى المدرسه</p>");
    const css = await fetch(new URL("css/style.css", server.url));
    expect(css.headers.get("content-type")).toBe("text/css; charset=utf-8");
  });

  it("answers HEAD without a body", async () => {
    const head = await fetch(server.url, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });

  it("answers 404 for missing files and files outside the folder, 405 for writes", async () => {
    expect((await fetch(new URL("nope.html", server.url))).status).toBe(404);
    expect((await fetch(`${server.url}%2e%2e/secret.txt`)).status).toBe(404);
    expect((await fetch(server.url, { method: "POST", body: "x" })).status).toBe(405);
  });
});
