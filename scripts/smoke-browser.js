#!/usr/bin/env node
// M3.3 smoke: load dist/worker/browser.js into a real Chromium, drive an
// analyze(dhcp.pcap) round-trip, assert the result.
//
// Depends on the `playwright` dev dep and a locally-installed chromium
// (`npx playwright install chromium`). In CI this is wired into the
// tshark-wasm workflow; locally the chromium download CDN may be blocked
// by the sandbox — run this on a machine with internet access to
// cdn.playwright.dev or override via the PLAYWRIGHT_CHROMIUM env var.

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const SAMPLES = path.join(ROOT, "samples");
const HTML = path.join(__dirname, "browser-smoke.html");
const [, WIRESHARK_VERSION] = fs
  .readFileSync(path.join(ROOT, "deps", "versions.env"), "utf8")
  .match(/^WIRESHARK_VERSION=(.*)$/m);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".pcap": "application/vnd.tcpdump.pcap",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

function serve(port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let filePath;
      if (req.url === "/" || req.url.startsWith("/?")) {
        filePath = HTML;
      } else if (req.url.startsWith("/samples/")) {
        filePath = path.join(SAMPLES, req.url.slice("/samples/".length));
      } else {
        // everything else served out of dist/
        filePath = path.join(DIST, req.url);
      }
      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(404, { "Content-Type": "text/plain" });
          res.end(`${req.url}: ${err.code || "error"}\n`);
          return;
        }
        const type = MIME[path.extname(filePath)] || "application/octet-stream";
        res.writeHead(200, { "Content-Type": type });
        res.end(data);
      });
    });
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

// Hard preconditions (surface the real problem early).
function requireBuild() {
  for (const f of [
    path.join(DIST, "worker", "browser.js"),
    path.join(DIST, "wasm", "tshark.wasm.gz"),
    path.join(SAMPLES, "dhcp.pcap"),
  ]) {
    if (!fs.existsSync(f)) {
      console.error(`[FAIL] required file missing: ${f}`);
      console.error("  run 'make js' (which runs 'make wireshark' + tsc + esbuild) first");
      process.exit(2);
    }
  }
}

function requirePlaywright() {
  try {
    return require("playwright");
  } catch {
    console.error("[FAIL] playwright not installed. Run 'npm install'.");
    process.exit(2);
  }
}

async function launchChromium(playwright) {
  try {
    return await playwright.chromium.launch({
      // In CI the runner is root inside a container-like env; --no-sandbox
      // avoids the bubblewrap/namespace requirement.
      args: ["--no-sandbox"],
    });
  } catch (err) {
    console.error("[FAIL] could not launch chromium:", err.message);
    console.error("  run 'npx playwright install chromium' first");
    process.exit(2);
  }
}

/** Collects what the page logs, to print it at the end. */
function collectLogs(page) {
  const logs = [];
  page.on("console", (msg) => logs.push(`[${msg.type()}] ${msg.text()}`));
  page.on("pageerror", (err) => logs.push(`[pageerror] ${err.stack || err}`));
  page.on("requestfailed", (req) =>
    logs.push(`[reqfail] ${req.url()} :: ${req.failure()?.errorText}`),
  );
  return logs;
}

/** The page puts its verdict in its title. */
async function passes(page, url) {
  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(
      () =>
        document.title.startsWith("PASS") || document.title.startsWith("FAIL"),
      null,
      { timeout: 60000 },
    );
    const title = await page.title();
    console.log("title:", title);
    return title.startsWith("PASS");
  } catch (err) {
    console.error("[FAIL] harness error:", err.message);
    return false;
  }
}

async function main() {
  requireBuild();
  const playwright = requirePlaywright();

  const server = await serve(0);
  const port = server.address().port;
  const url = `http://127.0.0.1:${port}/?wireshark=${WIRESHARK_VERSION}`;
  console.log(`serving at ${url}`);

  const browser = await launchChromium(playwright);
  const context = await browser.newContext();
  const page = await context.newPage();
  const logs = collectLogs(page);

  const passed = await passes(page, url);
  if (logs.length) {
    console.log("--- browser logs ---");
    for (const line of logs) console.log("  " + line);
  }
  await browser.close();
  server.close();
  process.exit(passed ? 0 : 1);
}

main().catch((err) => {
  console.error("smoke runner crashed:", err);
  process.exit(1);
});
