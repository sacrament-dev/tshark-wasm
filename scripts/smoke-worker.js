#!/usr/bin/env node
// M3.1 smoke test: spawn the compiled worker via node's worker_threads, talk
// to it through the client, assert the dhcp.pcap sample parses.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Worker } = require("node:worker_threads");

const workerPath = path.join(__dirname, "..", "dist", "worker", "index.js");
const samplePath = path.join(__dirname, "..", "samples", "dhcp.pcap");
const [, WIRESHARK_VERSION] = fs
  .readFileSync(path.join(__dirname, "..", "deps", "versions.env"), "utf8")
  .match(/^WIRESHARK_VERSION=(.*)$/m);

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

  const packets = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "samples", "packets.json"), "utf8"),
  );
  const samplePacket = async (name) =>
    (await client.hexToPcap(packets[name])).pcap;
  const tank = fs.readFileSync(
    path.join(__dirname, "..", "samples", "lua", "tank.lua"),
    "utf8",
  );

  let failures = 0;
  const cases = [
    [
      "M3.1: init returns Wireshark version",
      async () => {
        const result = await client.init();
        if (result.protocolVersion !== 1) throw new Error(`bad protocol ${result.protocolVersion}`);
        if (result.wiresharkVersion !== WIRESHARK_VERSION)
          throw new Error(`expected wireshark ${WIRESHARK_VERSION}, got ${result.wiresharkVersion}`);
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
      "M4: hexToPcap output round-trips through analyze",
      async () => {
        // Ethernet II, broadcast ARP request.
        const hex =
          "ff ff ff ff ff ff f4 6d 04 2e 68 24 08 06 00 01 08 00 06 04 00 01 " +
          "f4 6d 04 2e 68 24 c0 a8 01 03 00 00 00 00 00 00 c0 a8 01 04";
        const { pcap } = await client.hexToPcap(hex);
        const { json, text, summary } = await client.analyze(pcap, {
          output: ["json", "text"],
          rawFields: true,
        });
        if (summary.frames !== 1) throw new Error(`expected 1 frame, got ${summary.frames}`);
        const [bytes] = json[0]._source.layers.frame_raw;
        if (bytes !== hex.replaceAll(" ", "")) throw new Error(`frame bytes differ: ${bytes}`);
        const [, zone] = text.match(/^ +Arrival Time: .*\.\d+ (.*)$/m) ?? [];
        if (!/^([A-Z]{3,5}|[+-]\d{4})$/.test(zone)) throw new Error(`bad time zone name: ${zone}`);
        const textOnly = await client.analyze(pcap, { output: ["text"] });
        if (textOnly.json !== undefined) throw new Error("unrequested JSON output");
        if (JSON.stringify(textOnly.summary) !== JSON.stringify(summary))
          throw new Error(`text-only summary differs: ${JSON.stringify(textOnly.summary)}`);
        if (!text.includes("Address Resolution Protocol (request)"))
          throw new Error("no ARP details in the text output");
        return { protocols: summary.protocols.join(",") };
      },
    ],
    [
      "M4: a rejected display filter reports the tshark failure",
      async () => {
        const pcap = new Uint8Array(fs.readFileSync(samplePath));
        const error = await client
          .analyze(pcap, { displayFilter: "no such filter" })
          .then(() => null, (e) => e);
        if (error?.code !== -32000) throw new Error(`expected -32000, got ${error?.code}`);
        return { stderr: String(error.data.stderr).split("\n")[0] };
      },
    ],
    [
      "sessions: list, filter and dissect the frames of a capture",
      async () => {
        const pcap = new Uint8Array(fs.readFileSync(samplePath));
        const { session, frames } = await client.openSession(pcap);
        assert.equal(frames, 4);

        const page = await client.listFrames(session, { skip: 1, limit: 2 });
        assert.equal(page.total, 4);
        assert.deepEqual(page.frames.map((f) => f.index), [2, 3]);
        const { source, destination, protocol, length } = page.frames[0];
        assert.deepEqual(
          { source, destination, protocol, length },
          { source: "192.168.0.1", destination: "192.168.0.10", protocol: "DHCP", length: 342 },
        );

        const requests = await client.listFrames(session, {
          displayFilter: "dhcp.type == 1",
        });
        assert.equal(requests.total, 2);
        await assert.rejects(
          client.listFrames(session, { displayFilter: "dhcp.nope" }),
          { code: -32000, message: /"dhcp.nope" is not a valid protocol/ },
        );

        const { sources, tree } = await client.getFrame(session, 2);
        assert.equal(sources[0].hex.length, 342 * 2);
        const ip = tree.find((node) => node.name === "ip");
        assert.deepEqual(ip.bytes, { source: 0, offset: 14, length: 20 });
        const src = ip.children.find((node) => node.name === "ip.src");
        assert.equal(src.value, "192.168.0.1");
        return { frames };
      },
    ],
    [
      "sessions: opening a capture replaces the one before",
      async () => {
        const pcap = new Uint8Array(fs.readFileSync(samplePath));
        const old = await client.openSession(pcap);
        const { session } = await client.openSession(pcap, {
          preferences: { "ip.check_checksum": "TRUE" },
        });
        await assert.rejects(client.listFrames(old.session), { code: -32602 });
        const { tree } = await client.getFrame(session, 1);
        const labels = JSON.stringify(tree);
        assert.ok(labels.includes("Header checksum status: Good"), "preference not applied");
        await client.closeSession(session);
        await assert.rejects(client.getFrame(session, 1), { code: -32602 });
      },
    ],
    [
      "sessions: statistics, streams, objects and field names",
      async () => {
        const dhcp = await client.openSession(
          new Uint8Array(fs.readFileSync(samplePath)),
        );
        const { conversations, protocols, objects } =
          await client.getStatistics(dhcp.session);
        assert.equal(protocols[0].frames, 4);
        assert.equal(conversations.udp.length, 2);
        assert.deepEqual(conversations.udp[1].a, { address: "192.168.0.1", port: 67 });
        assert.deepEqual(objects, []);
        const filtered = await client.getStatistics(dhcp.session, "dhcp.type == 1");
        assert.equal(filtered.protocols[0].frames, 2);
        await assert.rejects(client.getStatistics(dhcp.session, "no such filter"), {
          code: -32000,
        });
        await assert.rejects(client.readObject(dhcp.session, "eo:http_0"), {
          code: -32000,
        });
        const { fields } = await client.completeField(dhcp.session, "dhcp.ty");
        assert.ok(fields.some(({ name }) => name === "dhcp.type"));

        const http = await client.openSession(await samplePacket("http"));
        const { streams } = await client.getFrame(http.session, 1);
        assert.deepEqual(streams.map(({ protocol }) => protocol), ["HTTP", "TCP"]);
        const { server, chunks } = await client.followStream(http.session, streams[1]);
        assert.equal(server.port, 80);
        assert.equal(chunks[0].sender, "client");
        assert.match(Buffer.from(chunks[0].data).toString(), /^GET /);
      },
    ],
    [
      "runTshark: output, exit code and written files",
      async () => {
        const files = { "dhcp.pcap": new Uint8Array(fs.readFileSync(samplePath)) };
        const args = ["-r", "dhcp.pcap", "-T", "fields", "-e", "dhcp.type"];
        const printed = await client.runTshark(args, files);
        assert.equal(printed.exitCode, 0);
        assert.equal(printed.stdout.trim().split("\n").length, 4);
        assert.deepEqual(printed.files, {});

        const failed = await client.runTshark(["-r", "missing.pcap"]);
        assert.notEqual(failed.exitCode, 0);
        assert.match(failed.stderr, /doesn't exist/);

        const written = await client.runTshark(
          ["-r", "dhcp.pcap", "-c", "1", "-w", "first.pcap"],
          files,
        );
        const { session, frames } = await client.openSession(written.files["first.pcap"]);
        assert.equal(frames, 1);
        await client.closeSession(session);
      },
    ],
    [
      "Lua: a dissector fills the packet list, the details and the filters",
      async () => {
        const { session, luaMessages } = await client.openSession(
          await samplePacket("lua-alarm"),
          { luaScripts: { "tank.lua": tank } },
        );
        assert.deepEqual(luaMessages, []);
        const { frames, total } = await client.listFrames(session, {
          displayFilter: "tank.temperature > 30 && tank.too_warm",
        });
        assert.equal(total, 1);
        assert.equal(frames[0].protocol, "TANK");
        assert.equal(frames[0].info, "Alarm from tank 7: 31.25 °C");
        const { tree } = await client.getFrame(session, 1);
        const layer = tree.find(({ name }) => name === "tank");
        assert.deepEqual(layer.bytes, { source: 0, offset: 42, length: 13 });
        const { fields } = await client.completeField(session, "tank.te");
        assert.deepEqual(fields.map(({ name }) => name), ["tank.temperature"]);
      },
    ],
    [
      "Lua: the scripts are gone for the next capture without them",
      async () => {
        const pcap = await samplePacket("lua-alarm");
        const { session } = await client.openSession(pcap);
        const { tree } = await client.getFrame(session, 1);
        assert.equal(tree.at(-1).name, "data");
      },
    ],
    [
      "Lua: tshark loads the scripts too, and shows what they print",
      async () => {
        const { stdout, files } = await client.runTshark(
          ["-r", "a.pcap", "-T", "fields", "-e", "tank.name"],
          { "a.pcap": await samplePacket("lua-reading") },
          { "tank.lua": tank, "z.lua": 'print("hello")' },
        );
        assert.equal(stdout, "hello\nサンゴ水槽\n");
        assert.deepEqual(files, {});
      },
    ],
    [
      "Lua: a script that fails is reported, and the others work",
      async () => {
        const { session, luaMessages } = await client.openSession(
          await samplePacket("lua-alarm"),
          {
            luaScripts: {
              "a-syntax.lua": "local = 1",
              "b-runtime.lua": "print('before')\nerror('no luck')",
              "tank.lua": tank,
            },
          },
        );
        const messages = luaMessages.join("\n");
        assert.match(messages, /^\ta-syntax\.lua:1: <name> expected near '='/m);
        assert.match(messages, /^before$/m);
        assert.match(messages, /^b-runtime\.lua:2: no luck/m);
        const { frames } = await client.listFrames(session);
        assert.equal(frames[0].protocol, "TANK");
      },
    ],
    [
      "Lua: printing during a request leaves the response intact",
      async () => {
        const { session, luaMessages } = await client.openSession(
          await samplePacket("lua-alarm"),
          {
            luaScripts: {
              "loud.lua": `
                local loud = Proto("loud", "Prints a lot")
                function loud.dissector() print("packet"); io.write("{") end
                register_postdissector(loud)`,
            },
          },
        );
        assert.equal(luaMessages[0], "packet");
        assert.equal((await client.getFrame(session, 1)).index, 1);
        assert.equal((await client.listFrames(session)).total, 1);
      },
    ],
    [
      "Lua: a script that ends Wireshark doesn't break the next capture",
      async () => {
        const pcap = await samplePacket("lua-alarm");
        await assert.rejects(
          client.openSession(pcap, {
            luaScripts: { "exit.lua": "print('bye') os.exit(0)" },
          }),
          { code: -32000, message: /^Wireshark stopped[^]*bye/ },
        );
        const { session } = await client.openSession(pcap, {
          luaScripts: {
            "exit.lua": `
              local exit = Proto("exit", "Ends when it sees packet 1 again")
              function exit.dissector(_, pinfo)
                if pinfo.visited then os.exit(0) end
              end
              register_postdissector(exit)`,
          },
        });
        for (let i = 0; i < 2; i++) {
          await assert.rejects(client.getFrame(session, 1), {
            code: -32000,
            message: /^Wireshark (has )?stopped/,
          });
        }
        assert.equal((await client.openSession(pcap)).frames, 1);
      },
    ],
    [
      "Lua: no way out of the memory of the program",
      async () => {
        const secret = path.join(os.tmpdir(), `tshark-wasm-${process.pid}`);
        fs.writeFileSync(secret, "secret");
        try {
          const { stdout, stderr } = await client.runTshark(["-v"], {}, {
            "escape.lua": `
              print("execute", os.execute(), os.execute("rm ${secret}"))
              print("popen", pcall(io.popen, "cat ${secret}"))
              print("loadlib", package.loadlib("libc.so.6", "system"))
              print("open", io.open("${secret}"))
              print("read", io.read())
              print("browser", pcall(browser_open_url, "https://example.com"))`,
          });
          assert.match(stdout, /^execute\tfalse\tnil\t/m, stdout + stderr);
          assert.match(stdout, /^popen\tfalse\t'popen' not supported/m);
          assert.match(stdout, /^loadlib\tnil\t/m);
          assert.match(stdout, /^open\tnil\t.*No such file/m);
          assert.match(stdout, /^read\tnil$/m);
          assert.match(stdout, /^browser\tfalse\t/m);
          assert.equal(fs.readFileSync(secret, "utf8"), "secret");
        } finally {
          fs.rmSync(secret);
        }
      },
    ],
    [
      "unknown methods return MethodNotFound",
      async () => {
        try {
          await new Promise((resolve, reject) => {
            const req = { id: 9999, method: "noSuchMethod" };
            const onMsg = (res) => {
              worker.off("message", onMsg);
              if (res.id !== 9999) return reject(new Error("id mismatch"));
              if (res.ok) return reject(new Error("expected error"));
              if (res.error.code !== -32601)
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
