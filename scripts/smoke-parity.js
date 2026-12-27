#!/usr/bin/env node
// The worker must return what native tshark returns for the same packets.
//
//   node scripts/smoke-parity.js            compare against the recorded output
//   node scripts/smoke-parity.js --record   record it again, from the native
//                                           text2pcap and tshark on PATH
//
// Record with the Wireshark version pinned in deps/versions.env, otherwise
// the comparison reports version differences. Don't record as root: Wireshark
// doesn't load the Lua scripts of root.

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Worker } = require("node:worker_threads");

const ROOT = path.join(__dirname, "..");
const PACKETS = path.join(ROOT, "samples", "packets.json");
const EXPECTED = path.join(ROOT, "samples", "packets.expected.json");
const LUA = path.join(ROOT, "samples", "lua");
const packets = JSON.parse(fs.readFileSync(PACKETS, "utf8"));

/** The packets called "lua-..." are for the dissectors in samples/lua/. */
function luaScriptsFor(name) {
  if (!name.startsWith("lua-")) return undefined;
  return Object.fromEntries(
    fs.readdirSync(LUA).map((file) => [
      file,
      fs.readFileSync(path.join(LUA, file), "utf8"),
    ]),
  );
}

// text2pcap stamps each packet with the current time, and names the output
// after its input, so those lines differ on every run.
const VOLATILE_JSON = /^frame\.(time|time_utc|time_epoch|offset_shift|time_delta|time_delta_displayed|time_relative|interface_id|interface_name|interface_description)(_tree)?(_raw)?$/;
const VOLATILE_TEXT = /^\s+(Arrival Time|UTC Arrival Time|Epoch Arrival Time|Interface name|Interface description):.*\n/gm;

// Errors in Lua name the script, and its folder isn't the same.
const PLUGIN_FOLDER = /[^\s<]*\/\.local\/lib\/wireshark\/plugins\//g;

function stable(value) {
  if (typeof value === "string") return value.replace(PLUGIN_FOLDER, "");
  if (Array.isArray(value)) return value.map(stable);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !VOLATILE_JSON.test(key))
      .map(([key, v]) => [stable(key), stable(v)]),
  );
}

const stableText = (text) =>
  text.replace(VOLATILE_TEXT, "").replace(PLUGIN_FOLDER, "");

function normalize(json, text) {
  return {
    json: stable(json).map((frame) => frame._source.layers),
    text: stableText(text),
  };
}

// The first three commands are the ones the Go server in packet-visualizer-be
// runs.
function native(hexData, luaScripts = {}) {
  const words = hexData.split(/\s+/).filter(Boolean);
  let dump = "";
  for (let i = 0; i < words.length; i += 16) {
    dump += `${i.toString(16).padStart(4, "0")} ${words.slice(i, i + 16).join(" ")}\n`;
  }
  // tshark refuses to read captures from the sockets Node uses for stdin, so
  // go through files where the Go server uses pipes.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tshark-parity-"));
  const run = (program, args) =>
    execFileSync(program, args, {
      cwd: dir,
      maxBuffer: 1 << 28,
      stdio: ["ignore", "pipe", "ignore"],
      // Ignore any personal Wireshark profile.
      env: { ...process.env, HOME: dir, XDG_CONFIG_HOME: dir },
    });
  fs.writeFileSync(path.join(dir, "in.txt"), dump);
  const plugins = path.join(dir, ".local", "lib", "wireshark", "plugins");
  fs.mkdirSync(plugins, { recursive: true });
  for (const [name, script] of Object.entries(luaScripts)) {
    fs.writeFileSync(path.join(plugins, name), script);
  }
  run("text2pcap", ["-l", "1", "in.txt", "in.pcap"]);
  const json = run("tshark", ["-T", "json", "-V", "-x", "-r", "in.pcap"]);
  const text = run("tshark", ["-o", "tcp.check_checksum:TRUE", "-V", "-r", "in.pcap"]);
  // Sessions know the whole capture before they dissect a frame, like
  // Wireshark's window does, and like tshark does with two passes.
  const details = run("tshark", ["-2", "-o", "tcp.check_checksum:TRUE", "-V", "-r", "in.pcap"]);
  fs.rmSync(dir, { recursive: true });
  return {
    ...normalize(JSON.parse(json), text.toString()),
    details: withoutHexdumps(stableText(details.toString())),
  };
}

function firstDifference(a, b, at = "") {
  if (a === b) return null;
  if (typeof a === "string" && typeof b === "string" && a.includes("\n")) {
    return firstLineDifference(a.split("\n"), b.split("\n"), at);
  }
  if (isObject(a) && isObject(b)) return firstFieldDifference(a, b, at);
  return `${at}: expected ${JSON.stringify(a)}, got ${JSON.stringify(b)}`;
}

const isObject = (value) => value !== null && typeof value === "object";

function firstLineDifference(a, b, at) {
  const i = a.findIndex((line, n) => line !== b[n]);
  const n = i === -1 ? a.length : i;
  return `${at} line ${n + 1}: expected ${JSON.stringify(a[n])}, got ${JSON.stringify(b[n])}`;
}

function firstFieldDifference(a, b, at) {
  const [keysA, keysB] = [Object.keys(a), Object.keys(b)];
  for (const key of new Set([...keysA, ...keysB])) {
    const found = firstDifference(a[key], b[key], `${at}/${key}`);
    if (found) return found;
  }
  // The page colors layers by their position, so the order counts too.
  if (keysA.join() !== keysB.join()) return `${at}: fields are in another order`;
  return null;
}

// tshark -V also prints the bytes of fields it can't interpret.
function withoutHexdumps(text) {
  return text.replace(/^[0-9a-f]{4}  .*\n/gm, "").replace(/\n+/g, "\n");
}

/** A session's tree for the first frame, laid out like tshark -V. */
async function sessionText(client, pcap, luaScripts) {
  const { session } = await client.openSession(pcap, {
    preferences: { "tcp.check_checksum": "TRUE" },
    luaScripts,
  });
  const { tree } = await client.getFrame(session, 1);
  const lines = (nodes, indent) =>
    nodes.flatMap(({ label, children = [] }) => [
      `${indent}${label}\n`,
      ...lines(children, `${indent}    `),
    ]);
  return stableText(lines(tree, "").join(""));
}

async function compare() {
  const expected = JSON.parse(fs.readFileSync(EXPECTED, "utf8"));
  const { createClient } = require(path.join(ROOT, "dist", "client", "index.js"));
  const worker = new Worker(path.join(ROOT, "dist", "worker", "index.js"));
  const client = createClient(worker);
  let failures = 0;

  for (const [name, hex] of Object.entries(packets)) {
    const luaScripts = luaScriptsFor(name);
    let problem;
    try {
      const { pcap } = await client.hexToPcap(hex);
      // Like the server, verify TCP checksums only for the text output.
      const { json } = await client.analyze(pcap, {
        output: ["json"],
        rawFields: true,
        resolveNames: true,
        luaScripts,
      });
      const { text } = await client.analyze(pcap, {
        output: ["text"],
        preferences: { "tcp.check_checksum": "TRUE" },
        resolveNames: true,
        luaScripts,
      });
      problem =
        firstDifference(expected[name], {
          ...normalize(json, text),
          details: await sessionText(client, pcap, luaScripts),
        });
    } catch (e) {
      problem = e.message;
    }
    console.log(`- parity: ${name} ... ${problem ? "FAIL" : "PASS"}`);
    if (problem) {
      failures++;
      console.error(`  ${problem}`);
    }
  }

  await client.terminate();
  if (failures > 0) {
    console.error(`\n${failures} packet(s) differ from native tshark`);
    process.exit(1);
  }
  console.log("\nall packets match native tshark");
}

if (process.argv.includes("--record")) {
  const recorded = Object.fromEntries(
    Object.entries(packets).map(([name, hex]) => [
      name,
      native(hex, luaScriptsFor(name)),
    ]),
  );
  fs.writeFileSync(EXPECTED, JSON.stringify(recorded, null, 1) + "\n");
  console.log(`recorded ${Object.keys(recorded).length} packets to ${EXPECTED}`);
} else {
  compare().catch((e) => {
    console.error("parity smoke crashed:", e);
    process.exit(1);
  });
}
