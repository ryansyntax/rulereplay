import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const importWorker = async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-${Math.random()}`);
  return (await import(workerUrl.href)).default;
};

const render = async (path = "/") => {
  const worker = await importWorker();
  return worker.fetch(
    new Request(`https://docs.rulereplay.test${path}`, {
      headers: {
        accept: "text/html",
        host: "docs.rulereplay.test",
        "x-forwarded-host": "docs.rulereplay.test",
        "x-forwarded-proto": "https",
      },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
};

test("server-renders the completed product home", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>Executable application laws · RuleReplay<\/title>/i);
  assert.match(html, /When your system tells five stories/);
  assert.match(html, /checkout\.total-agrees/);
  assert.match(html, /The five laws|deliberately small vocabulary/i);
  assert.match(html, /Search docs/);
  assert.match(html, /https:\/\/docs\.rulereplay\.test\/og\.png/);
  assert.match(html, /\/favicon\.ico/);
  assert.match(html, /\/rulereplay-logo\.png/);
  assert.doesNotMatch(
    html,
    /codex-preview|Your site is taking shape|react-loading-skeleton/i,
  );
});

test("serves searchable, versioned documentation", async () => {
  const response = await render("/docs/latest/getting-started");
  assert.equal(response.status, 200);

  const html = await response.text();
  assert.match(html, /<title>Getting started · RuleReplay<\/title>/i);
  assert.match(html, /Install the smallest useful stack/);
  assert.match(html, /Choose the right law/);
  assert.match(html, /TypeScript API reference/);
  assert.match(html, /Search documentation/);
  assert.match(html, /Latest · v0\.1/);
  assert.match(html, /npm install --save-dev @rulereplay\/core/);
});

test("keeps the stable PHP reference route available", async () => {
  const response = await render("/docs/v0.1/api-php");
  assert.equal(response.status, 200);

  const html = await response.text();
  assert.match(html, /<title>PHP API reference · RuleReplay<\/title>/i);
  assert.match(html, /Native PHP law definitions/);
  assert.match(html, /PHPStan at maximum strictness/);
  assert.match(html, /Version 0\.1/);
});

test("returns a real not-found response for unknown docs", async () => {
  const response = await render("/docs/latest/not-a-real-page");
  assert.equal(response.status, 404);
  assert.match(await response.text(), /unresolved authority/i);
});

test("ships the exact brand and social assets", async () => {
  const [image, logo, icon, favicon] = await Promise.all([
    readFile(new URL("../public/og.png", import.meta.url)),
    readFile(new URL("../public/rulereplay-logo.png", import.meta.url)),
    readFile(new URL("../public/icon.png", import.meta.url)),
    readFile(new URL("../public/favicon.ico", import.meta.url)),
  ]);
  for (const png of [image, logo, icon]) {
    assert.equal(png.subarray(1, 4).toString("ascii"), "PNG");
  }
  assert.equal(image.readUInt32BE(16), 1200);
  assert.equal(image.readUInt32BE(20), 630);
  assert.equal(logo.readUInt32BE(16), 256);
  assert.equal(logo.readUInt32BE(20), 256);
  assert.equal(icon.readUInt32BE(16), 64);
  assert.equal(icon.readUInt32BE(20), 64);
  assert.deepEqual([...favicon.subarray(0, 4)], [0, 0, 1, 0]);
});

test("derives crawl metadata from the deployed request host", async () => {
  const [sitemapResponse, robotsResponse] = await Promise.all([
    render("/sitemap.xml"),
    render("/robots.txt"),
  ]);
  assert.equal(sitemapResponse.status, 200);
  assert.equal(robotsResponse.status, 200);

  const sitemap = await sitemapResponse.text();
  assert.match(sitemap, /https:\/\/docs\.rulereplay\.test/);
  assert.doesNotMatch(sitemap, /https:\/\/rulereplay\.com/);

  const robots = await robotsResponse.text();
  assert.match(
    robots,
    /Sitemap: https:\/\/docs\.rulereplay\.test\/sitemap\.xml/,
  );
});
