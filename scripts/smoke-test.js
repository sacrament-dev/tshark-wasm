#!/usr/bin/env node
// Smoke tests covering M1 (tshark -v) and M2 (analyze a pcap via MEMFS).

const fs = require("node:fs");
const path = require("node:path");
const { createRunner, analyze } = require("./analyze.js");

const SAMPLE_PCAP = path.join(__dirname, "..", "samples", "dhcp.pcap");

async function expectVersionBanner() {
  const runner = await createRunner();
  const { exitCode, stdout } = runner.run(["-v"]);
  if (exitCode !== 0) {
    throw new Error(`tshark -v exited with code ${exitCode}`);
  }
  if (!/TShark \(Wireshark\)/.test(stdout)) {
    throw new Error(`version banner not found in:\n${stdout}`);
  }
  const version = stdout.match(/TShark \(Wireshark\) (\S+)/)[1];
  return { version };
}

async function expectDhcpAnalysis() {
  const bytes = fs.readFileSync(SAMPLE_PCAP);
  const { frames } = await analyze(bytes);
  if (frames.length !== 4) {
    throw new Error(`expected 4 DHCP frames, got ${frames.length}`);
  }
  for (const frame of frames) {
    const proto = frame._source?.layers?.frame?.["frame.protocols"];
    if (!/dhcp/.test(proto)) {
      throw new Error(`expected dhcp in protocols, got ${proto}`);
    }
  }
  return { frameCount: frames.length };
}

async function main() {
  let failures = 0;
  const cases = [
    ["M1: tshark -v emits version banner", expectVersionBanner],
    ["M2: analyze(dhcp.pcap) returns 4 DHCP frames", expectDhcpAnalysis],
  ];

  for (const [name, fn] of cases) {
    process.stdout.write(`- ${name} ... `);
    try {
      const info = await fn();
      const detail = info && Object.keys(info).length
        ? ` (${JSON.stringify(info)})`
        : "";
      console.log(`PASS${detail}`);
    } catch (err) {
      failures += 1;
      console.log("FAIL");
      console.error(`  ${err.message}`);
      if (err.stack) console.error(err.stack.split("\n").slice(1, 4).join("\n"));
    }
  }

  if (failures > 0) {
    console.error(`\n${failures} test(s) failed`);
    process.exit(1);
  }
  console.log("\nall smoke tests passed");
}

main().catch((err) => {
  console.error("smoke test runner crashed:", err);
  process.exit(1);
});
