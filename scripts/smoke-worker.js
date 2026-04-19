#!/usr/bin/env node
// M3.1 smoke test: spawn the compiled worker via node's worker_threads, talk
// to it through the client, assert the dhcp.pcap sample parses.

const fs = require("node:fs");
const path = require("node:path");
const { Worker } = require("node:worker_threads");

const workerPath = path.join(__dirname, "..", "dist", "worker", "index.js");
const samplePath = path.join(__dirname, "..", "samples", "dhcp.pcap");

if (!fs.existsSync(workerPath)) {
  console.error(`[FAIL] worker bundle missing at ${workerPath}. Run 'make js' first.`);
  process.exit(1);
}

const { createClient } = require(path.join(__dirname, "..", "dist", "client", "index.js"));

async function main() {
  const worker = new Worker(workerPath);
  const client = createClient(worker);
  worker.on("error", (err) => {
    console.error("[worker error]", err);
    process.exit(1);
  });

  let failures = 0;
  const cases = [
    [
      "M3.1: init returns Wireshark version",
      async () => {
        const result = await client.init();
        if (result.protocolVersion !== 1) throw new Error(`bad protocol ${result.protocolVersion}`);
        if (!/^4\.4\./.test(result.wiresharkVersion))
          throw new Error(`unexpected wireshark version ${result.wiresharkVersion}`);
        return { wireshark: result.wiresharkVersion };
      },
    ],
    [
      "M3.1: analyze(dhcp.pcap) returns 4 DHCP frames with protocol summary",
      async () => {
        const pcap = new Uint8Array(fs.readFileSync(samplePath));
        const { summary } = await client.analyze(pcap);
        if (summary.frames !== 4)
          throw new Error(`expected 4 frames, got ${summary.frames}`);
        if (!summary.protocols.includes("dhcp"))
          throw new Error(`expected 'dhcp' in protocols, got ${summary.protocols.join(",")}`);
        return { frames: summary.frames, protocols: summary.protocols.join(",") };
      },
    ],
    [
      "M3.1: analyze succeeds twice in a row (fresh module per call)",
      async () => {
        const pcap = new Uint8Array(fs.readFileSync(samplePath));
        await client.analyze(pcap);
        const r = await client.analyze(pcap);
        if (r.summary.frames !== 4) throw new Error(`second call returned ${r.summary.frames}`);
        return { secondFrames: r.summary.frames };
      },
    ],
    [
      "M3.1: unimplemented method returns NotImplemented error",
      async () => {
        try {
          await new Promise((resolve, reject) => {
            const req = { id: 9999, method: "hexToPcap", params: { hex: "00" } };
            const onMsg = (res) => {
              worker.off("message", onMsg);
              if (res.id !== 9999) return reject(new Error("id mismatch"));
              if (res.ok) return reject(new Error("expected error"));
              if (res.error.code !== -32001)
                return reject(new Error(`bad code ${res.error.code}`));
              resolve();
            };
            worker.on("message", onMsg);
            worker.postMessage(req);
          });
          return { stub: "error path works" };
        } catch (e) {
          throw e;
        }
      },
    ],
  ];

  for (const [name, fn] of cases) {
    process.stdout.write(`- ${name} ... `);
    try {
      const info = await fn();
      const detail = info ? ` (${JSON.stringify(info)})` : "";
      console.log(`PASS${detail}`);
    } catch (err) {
      failures++;
      console.log("FAIL");
      console.error(`  ${err.message}`);
    }
  }

  await client.terminate();

  if (failures > 0) {
    console.error(`\n${failures} test(s) failed`);
    process.exit(1);
  }
  console.log("\nall worker smoke tests passed");
}

main().catch((err) => {
  console.error("smoke runner crashed:", err);
  process.exit(1);
});
