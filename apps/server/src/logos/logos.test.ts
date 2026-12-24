import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import type { ServerConfig } from "../config.js";
import type { DatabaseHandle } from "../db/client.js";
import { openTestDatabase } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import { createApp } from "../http/app.js";
import { LogoDomainSchema, createLogoService } from "./index.js";

const LOGO_DEV_PNG = Buffer.from("logo.dev png bytes");
const LOGO_DEV_DARK_PNG = Buffer.from("logo.dev dark png bytes");
const HUNTER_AVIF = Buffer.from("hunter avif bytes");
const FAVICON_ICO = Buffer.from("favicon ico bytes");

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c ^= bytes[i] ?? 0;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function makeTransparentSquarePng(r: number, g: number, b: number): Buffer {
  const width = 8;
  const height = 8;
  const stride = width * 4;
  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y += 1) {
    const row = y * (1 + stride);
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      if (x >= 2 && x < 6 && y >= 2 && y < 6) {
        const px = row + 1 + x * 4;
        raw[px] = r;
        raw[px + 1] = g;
        raw[px + 2] = b;
        raw[px + 3] = 255;
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function readCornerRgbFromRgbPng(bytes: Buffer): [number, number, number] {
  let offset = 8;
  const idat: Buffer[] = [];
  while (offset + 12 <= bytes.length) {
    const len = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    if (type === "IDAT") {
      idat.push(bytes.subarray(offset + 8, offset + 8 + len));
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  return [raw[1] ?? 0, raw[2] ?? 0, raw[3] ?? 0];
}

function image(bytes: Buffer, contentType: string): Response {
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { "content-type": contentType },
  });
}

/** What logos.hunter.io answers for a domain it has no logo for. */
function hunterMiss(): Response {
  return new Response("Not Found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

/** What img.logo.dev answers for an invalid token. */
function logoDevBadToken(): Response {
  return Response.json({ msg: "invalid api token" }, { status: 401 });
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Records every URL the server fetches and answers it with `route`. */
function fakeWeb(route: (url: URL) => Response | Promise<Response>) {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push(url);
    return route(new URL(url));
  };
  return { calls, fetchImpl };
}

const handles: DatabaseHandle[] = [];

afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.close();
  }
});

function createHarness(fetchImpl: typeof fetch) {
  const handle = openTestDatabase();
  handles.push(handle);
  const dataDir = path.join(os.tmpdir(), "nightswatch-logos-test");
  const config: ServerConfig = {
    host: "127.0.0.1",
    port: 0,
    dataDir,
    checkpointsDir: path.join(dataDir, "checkpoints"),
    dbPath: ":memory:",
    webDistDir: path.join(os.tmpdir(), "nightswatch-web-dist-missing"),
    extensionId: null,
    submitUrlRewrites: [],
    auth: { mode: "local" },
  };
  const app = createApp({
    db: handle.db,
    sqlite: handle.sqlite,
    config,
    eventBus: new EventBus(),
    fetchImpl,
    providerWhichImpl: () => null,
  });
  const getLogo = (domain: string) => app.request(`/api/logos/${domain}`);
  const saveLogoDevKey = async (value: string | null) => {
    const res = await app.request("/api/connections/secrets/logo_dev", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value }),
    });
    expect(res.status).toBe(200);
  };
  return { handle, getLogo, saveLogoDevKey };
}

async function expectImage(res: Response, bytes: Buffer, contentType: string) {
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe(contentType);
  expect(res.headers.get("cache-control")).toBe("private, max-age=2592000");
  expect(Buffer.from(await res.arrayBuffer())).toEqual(bytes);
}

describe("GET /api/logos/:domain", () => {
  it("fetches logo.dev first with the saved key and serves its image", async () => {
    const web = fakeWeb((url) =>
      url.hostname === "img.logo.dev" ? image(LOGO_DEV_PNG, "image/png") : hunterMiss(),
    );
    const { getLogo, saveLogoDevKey } = createHarness(web.fetchImpl);
    await saveLogoDevKey("  pk_live_key  ");

    await expectImage(await getLogo("stripe.com"), LOGO_DEV_PNG, "image/png");

    expect(web.calls).toHaveLength(1);
    const requested = new URL(web.calls[0] ?? "");
    expect(`${requested.origin}${requested.pathname}`).toBe("https://img.logo.dev/stripe.com");
    expect(requested.searchParams.get("token")).toBe("pk_live_key");
    expect(requested.searchParams.get("theme")).toBe("light");
    expect(requested.searchParams.get("fallback")).toBe("404");
  });

  it("passes theme=dark and theme=light to logo.dev and caches each theme independently", async () => {
    const web = fakeWeb((url) => {
      if (url.hostname === "img.logo.dev") {
        return url.searchParams.get("theme") === "dark"
          ? image(LOGO_DEV_DARK_PNG, "image/png")
          : image(LOGO_DEV_PNG, "image/png");
      }
      return hunterMiss();
    });
    const { getLogo, saveLogoDevKey } = createHarness(web.fetchImpl);
    await saveLogoDevKey("pk_live_key");

    await expectImage(await getLogo("stripe.com?theme=light"), LOGO_DEV_PNG, "image/png");
    await expectImage(await getLogo("stripe.com?theme=dark"), LOGO_DEV_DARK_PNG, "image/png");
    await expectImage(await getLogo("stripe.com?theme=light"), LOGO_DEV_PNG, "image/png");
    await expectImage(await getLogo("stripe.com?theme=dark"), LOGO_DEV_DARK_PNG, "image/png");

    expect(web.calls).toHaveLength(2);
    expect(new URL(web.calls[0] ?? "").searchParams.get("theme")).toBe("light");
    expect(new URL(web.calls[1] ?? "").searchParams.get("theme")).toBe("dark");
  });

  it("serves pure-white board/posting logos transparently in dark mode and over #18181b in light mode", async () => {
    const whiteLogo = makeTransparentSquarePng(255, 255, 255);
    const web = fakeWeb((url) =>
      url.href === "https://cdn.example.com/whitemark.png"
        ? image(whiteLogo, "image/png")
        : hunterMiss(),
    );
    const { handle, getLogo } = createHarness(web.fetchImpl);
    handle.sqlite
      .prepare(
        `INSERT INTO job_postings (id, source, external_id, company, company_logo_url, title, location, remote_policy, url, filter_verdict, keyword_spans_json, discovered_at)
         VALUES ('job-whitemark', 'greenhouse', 'wm-1', 'WhiteMark', 'https://cdn.example.com/whitemark.png', 'Engineer', 'Remote', 'Remote', 'https://boards.greenhouse.io/whitemark/jobs/1', 'passed', '[]', '2026-12-01T00:00:00Z')`,
      )
      .run();

    await expectImage(await getLogo("whitemark.com?theme=dark"), whiteLogo, "image/png");

    const lightRes = await getLogo("whitemark.com?theme=light");
    expect(lightRes.status).toBe(200);
    expect(lightRes.headers.get("content-type")).toBe("image/png");
    const lightBytes = Buffer.from(await lightRes.arrayBuffer());
    expect(lightBytes).not.toEqual(whiteLogo);
    expect(readCornerRgbFromRgbPng(lightBytes)).toEqual([24, 24, 27]);
  });

  it("serves dark board/posting logos over #f4f4f5 in dark mode and transparently in light mode without logo.dev", async () => {
    const darkLogo = makeTransparentSquarePng(12, 12, 14);
    const web = fakeWeb((url) =>
      url.href === "https://cdn.example.com/darkmark.png"
        ? image(darkLogo, "image/png")
        : hunterMiss(),
    );
    const { handle, getLogo } = createHarness(web.fetchImpl);
    handle.sqlite
      .prepare(
        `INSERT INTO boards (id, source, board_token, company, company_logo_url, status, discovery_source, created_at, updated_at)
         VALUES ('board-darkmark', 'greenhouse', 'darkmark', 'DarkMark', 'https://cdn.example.com/darkmark.png', 'active', 'seed', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')`,
      )
      .run();

    await expectImage(await getLogo("darkmark.com?theme=light"), darkLogo, "image/png");

    const darkRes = await getLogo("darkmark.com?theme=dark");
    expect(darkRes.status).toBe(200);
    expect(darkRes.headers.get("content-type")).toBe("image/png");
    const darkBytes = Buffer.from(await darkRes.arrayBuffer());
    expect(darkBytes).not.toEqual(darkLogo);
    expect(readCornerRgbFromRgbPng(darkBytes)).toEqual([244, 244, 245]);
  });

  it("rejects an invalid theme query parameter with HTTP 400", async () => {
    const web = fakeWeb(() => image(HUNTER_AVIF, "image/avif"));
    const { getLogo } = createHarness(web.fetchImpl);

    const res = await getLogo("stripe.com?theme=sepia");
    expect(res.status).toBe(400);
    expect(web.calls).toEqual([]);
  });

  it("falls through to Hunter when logo.dev misses or rejects the key", async () => {
    const web = fakeWeb((url) => {
      if (url.hostname === "img.logo.dev") {
        return url.pathname === "/stripe.com"
          ? new Response("Not Found", { status: 404 })
          : logoDevBadToken();
      }
      return url.hostname === "logos.hunter.io" ? image(HUNTER_AVIF, "image/avif") : hunterMiss();
    });
    const { getLogo, saveLogoDevKey } = createHarness(web.fetchImpl);
    await saveLogoDevKey("pk_live_key");

    await expectImage(await getLogo("stripe.com"), HUNTER_AVIF, "image/avif");
    await expectImage(await getLogo("linear.app"), HUNTER_AVIF, "image/avif");

    expect(web.calls.map((call) => new URL(call).host)).toEqual([
      "img.logo.dev",
      "logos.hunter.io",
      "img.logo.dev",
      "logos.hunter.io",
    ]);
  });

  it("falls through to the site favicon when Hunter has no logo", async () => {
    const web = fakeWeb((url) =>
      url.hostname === "logos.hunter.io" ? hunterMiss() : image(FAVICON_ICO, "image/x-icon"),
    );
    const { getLogo } = createHarness(web.fetchImpl);

    await expectImage(await getLogo("acme.dev"), FAVICON_ICO, "image/x-icon");

    expect(web.calls).toEqual(["https://logos.hunter.io/acme.dev", "https://acme.dev/favicon.ico"]);
  });

  it("falls back to HTML link rel=icon when /favicon.ico returns 404", async () => {
    const web = fakeWeb((url) => {
      if (url.hostname === "acme.dev" && url.pathname === "/") {
        return new Response(
          '<html><head><link rel="icon" type="image/png" href="/images/icon-32.png" /></head></html>',
          { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
        );
      }
      if (url.hostname === "acme.dev" && url.pathname === "/images/icon-32.png") {
        return image(FAVICON_ICO, "image/png");
      }
      return hunterMiss();
    });
    const { getLogo } = createHarness(web.fetchImpl);

    await expectImage(await getLogo("acme.dev"), FAVICON_ICO, "image/png");
  });

  it("resolves Ashby board logo and declared publicWebsite fallback without guessing unrelated domains", async () => {
    const web = fakeWeb((url) => {
      if (url.hostname === "jobs.ashbyhq.com" && url.pathname === "/Clera") {
        return new Response(
          '<html><script>{"logoSquareImageUrl":"https://app.ashbyhq.com/api/images/clera.png","publicWebsite":"https://getclera.com/"}</script></html>',
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      if (url.hostname === "app.ashbyhq.com" && url.pathname === "/api/images/clera.png") {
        return image(LOGO_DEV_PNG, "image/png");
      }
      if (url.hostname === "jobs.ashbyhq.com" && url.pathname === "/StartupLab") {
        return new Response(
          '<html><script>{"publicWebsite":"https://startuplab.ai/"}</script></html>',
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      if (url.hostname === "startuplab.ai" && url.pathname === "/favicon.ico") {
        return image(FAVICON_ICO, "image/x-icon");
      }
      return hunterMiss();
    });
    const { handle, getLogo } = createHarness(web.fetchImpl);
    handle.sqlite
      .prepare(
        `INSERT INTO boards (id, source, board_token, company, company_logo_url, status, discovery_source, created_at, updated_at)
         VALUES
           ('board-ashby-clera', 'ashby', 'Clera', 'Clera', NULL, 'active', 'seed', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
           ('board-ashby-startuplab', 'ashby', 'StartupLab', 'StartupLab', NULL, 'active', 'seed', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')`,
      )
      .run();

    await expectImage(await getLogo("clera.com"), LOGO_DEV_PNG, "image/png");
    await expectImage(await getLogo("startuplab.com"), FAVICON_ICO, "image/x-icon");
    expect((await getLogo("unknowncorp.com")).status).toBe(404);
    expect(web.calls.some((call) => call.includes("getunknowncorp.com"))).toBe(false);
  });

  it("rejects responses that are not usable raster images and remembers the miss", async () => {
    const web = fakeWeb((url) => {
      if (url.hostname === "logos.hunter.io") {
        return url.pathname === "/html.dev"
          ? new Response("<html></html>", { headers: { "content-type": "text/html" } })
          : image(Buffer.alloc(600 * 1024), "image/png");
      }
      return url.hostname === "html.dev"
        ? new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } })
        : image(Buffer.alloc(0), "image/x-icon");
    });
    const { getLogo } = createHarness(web.fetchImpl);

    expect((await getLogo("html.dev")).status).toBe(404);
    expect((await getLogo("huge.dev")).status).toBe(404);
    expect(web.calls).toEqual([
      "https://logos.hunter.io/html.dev",
      "https://html.dev/favicon.ico",
      "https://logos.hunter.io/huge.dev",
      "https://huge.dev/favicon.ico",
    ]);

    expect((await getLogo("html.dev")).status).toBe(404);
    expect((await getLogo("huge.dev")).status).toBe(404);
    expect(web.calls).toHaveLength(4);
  });

  it("caches remembered 404 misses in HTTP responses, while marking unreachable and stale-version misses no-store", async () => {
    let unreachable = false;
    const web = fakeWeb(() => {
      if (unreachable) {
        throw new TypeError("fetch failed");
      }
      return hunterMiss();
    });
    const { getLogo, saveLogoDevKey } = createHarness(web.fetchImpl);

    const miss = await getLogo("missing.dev");
    expect(miss.status).toBe(404);
    expect(miss.headers.get("cache-control")).toBe("private, max-age=86400");

    const cachedMiss = await getLogo("missing.dev?v=hunter");
    expect(cachedMiss.status).toBe(404);
    expect(cachedMiss.headers.get("cache-control")).toBe("private, max-age=86400");
    expect(web.calls).toHaveLength(3);

    await saveLogoDevKey("pk_live_key");
    const staleMiss = await getLogo("missing.dev?v=hunter");
    expect(staleMiss.status).toBe(404);
    expect(staleMiss.headers.get("cache-control")).toBe("no-store");

    unreachable = true;
    const offline = await getLogo("offline.dev");
    expect(offline.status).toBe(404);
    expect(offline.headers.get("cache-control")).toBe("no-store");
  });

  it("does not remember a miss when no provider could be reached", async () => {
    let online = false;
    const web = fakeWeb((url) => {
      if (!online) {
        throw new TypeError("fetch failed");
      }
      return url.hostname === "logos.hunter.io" ? image(HUNTER_AVIF, "image/avif") : hunterMiss();
    });
    const { getLogo } = createHarness(web.fetchImpl);

    expect((await getLogo("stripe.com")).status).toBe(404);
    expect(web.calls).toHaveLength(2);

    online = true;
    await expectImage(await getLogo("stripe.com"), HUNTER_AVIF, "image/avif");
    expect(web.calls).toHaveLength(3);
  });

  it("resolves concurrent requests for a domain once and serves later requests from the cache", async () => {
    const hunter = deferred<Response>();
    const web = fakeWeb(() => hunter.promise);
    const { getLogo } = createHarness(web.fetchImpl);

    const pending = [getLogo("stripe.com"), getLogo("stripe.com"), getLogo("stripe.com")];
    hunter.resolve(image(HUNTER_AVIF, "image/avif"));
    for (const res of await Promise.all(pending)) {
      await expectImage(res, HUNTER_AVIF, "image/avif");
    }
    await expectImage(await getLogo("stripe.com"), HUNTER_AVIF, "image/avif");

    expect(web.calls).toEqual(["https://logos.hunter.io/stripe.com"]);
  });

  it("rejects domains that are not public hostnames before fetching anything", async () => {
    const web = fakeWeb(() => image(HUNTER_AVIF, "image/avif"));
    const { getLogo } = createHarness(web.fetchImpl);

    for (const domain of [
      "localhost",
      "127.0.0.1",
      "stripe",
      "STRIPE.COM",
      "stripe.com%3A8080",
      "stripe.com%2Ffavicon.ico",
      "%5B%3A%3A1%5D",
      "printer.local",
      "router.lan",
      "under_score.com",
      "-stripe.com",
      "stripe..com",
      "stripe.com.",
    ]) {
      expect((await getLogo(domain)).status, domain).toBe(400);
    }
    expect((await getLogo("stripe.com/favicon.ico")).status).toBe(404);
    expect(web.calls).toEqual([]);
  });

  it("walks the providers again after the logo.dev key is saved or cleared", async () => {
    const web = fakeWeb((url) =>
      url.hostname === "img.logo.dev"
        ? image(LOGO_DEV_PNG, "image/png")
        : image(HUNTER_AVIF, "image/avif"),
    );
    const { getLogo, saveLogoDevKey } = createHarness(web.fetchImpl);

    await expectImage(await getLogo("stripe.com"), HUNTER_AVIF, "image/avif");
    await saveLogoDevKey("pk_live_key");
    await expectImage(await getLogo("stripe.com"), LOGO_DEV_PNG, "image/png");
    const stale = await getLogo("stripe.com?v=hunter");
    expect(stale.headers.get("cache-control")).toBe("no-store");
    await saveLogoDevKey(null);
    await expectImage(await getLogo("stripe.com"), HUNTER_AVIF, "image/avif");

    expect(web.calls.map((call) => new URL(call).host)).toEqual([
      "logos.hunter.io",
      "img.logo.dev",
      "logos.hunter.io",
    ]);
  });

  it("does not cache a resolution that started before the key changed", async () => {
    const slowHunter = deferred<Response>();
    const web = fakeWeb((url) =>
      url.hostname === "img.logo.dev" ? image(LOGO_DEV_PNG, "image/png") : slowHunter.promise,
    );
    const { getLogo, saveLogoDevKey } = createHarness(web.fetchImpl);

    const beforeKey = getLogo("stripe.com");
    await saveLogoDevKey("pk_live_key");
    slowHunter.resolve(image(HUNTER_AVIF, "image/avif"));
    await expectImage(await beforeKey, HUNTER_AVIF, "image/avif");

    await expectImage(await getLogo("stripe.com"), LOGO_DEV_PNG, "image/png");
  });
});

describe("createLogoService cache lifetimes", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const stripe = LogoDomainSchema.parse("stripe.com");

  function createService(route: (url: URL) => Response) {
    const handle = openTestDatabase();
    handles.push(handle);
    const web = fakeWeb(route);
    let nowMs = Date.parse("2026-12-01T00:00:00.000Z");
    const service = createLogoService({
      db: handle.db,
      fetchImpl: web.fetchImpl,
      now: () => nowMs,
    });
    const advanceDays = (days: number) => {
      nowMs += days * DAY_MS;
    };
    return { service, web, advanceDays };
  }

  it("keeps a found logo for 30 days", async () => {
    const { service, web, advanceDays } = createService(() => image(HUNTER_AVIF, "image/avif"));

    await service.get(stripe);
    advanceDays(29);
    expect(await service.get(stripe)).toEqual({ contentType: "image/avif", bytes: HUNTER_AVIF });
    expect(web.calls).toHaveLength(1);

    advanceDays(2);
    await service.get(stripe);
    expect(web.calls).toHaveLength(2);
  });

  it("keeps a miss for 7 days", async () => {
    const { service, web, advanceDays } = createService(() => hunterMiss());

    expect(await service.get(stripe)).toBeNull();
    const firstLookupCalls = web.calls.length;
    expect(firstLookupCalls).toBeGreaterThan(0);
    advanceDays(6);
    expect(await service.get(stripe)).toBeNull();
    expect(web.calls).toHaveLength(firstLookupCalls);

    advanceDays(2);
    await service.get(stripe);
    expect(web.calls).toHaveLength(firstLookupCalls * 2);
  });
});
