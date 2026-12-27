#!/usr/bin/env node
// Smoke tests covering M1 (tshark -v) and M2 (analyze a pcap via MEMFS).

const fs = require("node:fs");
const Module = require("node:module");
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

/** Emscripten makes its sockets with the package "ws" in Node.js. */
function catchSockets() {
  const urls = [];
  const load = Module._load;
  Module._load = (name, ...rest) =>
    name === "ws"
      ? function WebSocket(url) {
          urls.push(url);
          throw new Error("no sockets in this test");
        }
      : load(name, ...rest);
  return urls;
}

async function expectNoNetwork() {
  const urls = catchSockets();
  const createTshark = require("../build/wireshark/run/tshark.js");
  const lines = [];
  const module = await createTshark({
    print: (line) => lines.push(line),
    printErr: (line) => lines.push(line),
  });
  module.FS.writeFile("/a.pcap", fs.readFileSync(SAMPLE_PCAP));
  const plugins = "/home/web_user/.local/lib/wireshark/plugins";
  module.FS.mkdirTree(plugins);
  // Wireshark asks this server for the names of the addresses in the capture.
  module.FS.writeFile(
    `${plugins}/lookup.lua`,
    `Dir.make("/etc")
    local file = assert(io.open("/etc/resolv.conf", "w"))
    file:write("nameserver 203.0.113.9\\n")
    file:close()
    set_preference("nameres.network_name", true)
    print("lookups", get_preference("nameres.network_name"))`,
  );
  const exitCode = module.callMain(["-r", "/a.pcap", "-N", "nN"]);
  if (exitCode !== 0 || !lines.includes("lookups\ttrue")) {
    throw new Error(`the script did not work:\n${lines.join("\n")}`);
  }
  if (urls.length > 0) throw new Error(`opened ${urls.join()}`);
}

async function main() {
  let failures = 0;
  const cases = [
    ["M1: tshark -v emits version banner", expectVersionBanner],
    ["M2: analyze(dhcp.pcap) returns 4 DHCP frames", expectDhcpAnalysis],
    ["Lua: a script can't turn on lookups over the network", expectNoNetwork],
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
