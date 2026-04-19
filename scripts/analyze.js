// Thin Node-side wrapper over tshark.wasm. The first argument is the path to
// the emscripten-generated tshark.js factory; the rest is a convenience API.
//
// Not exposed as the public API of this package yet (that's M3, under
// src/worker/). We keep it here under scripts/ so it can double as a smoke
// driver for M2.

const fs = require("node:fs");
const path = require("node:path");

async function createRunner({ wasmEntry } = {}) {
  const entry =
    wasmEntry ||
    path.join(__dirname, "..", "build", "wireshark", "run", "tshark.js");
  const createTshark = require(entry);

  let stdout = "";
  let stderr = "";
  const module = await createTshark({
    print: (line) => {
      stdout += line + "\n";
    },
    printErr: (line) => {
      stderr += line + "\n";
    },
  });

  return {
    module,
    // Run tshark with the given args, optionally after mounting `files` into
    // MEMFS. `files` is a map of virtual absolute paths -> Uint8Array | Buffer.
    // Returns {exitCode, stdout, stderr}.
    run(args, files = {}) {
      stdout = "";
      stderr = "";
      for (const [virtualPath, bytes] of Object.entries(files)) {
        const dir = path.posix.dirname(virtualPath);
        if (dir && dir !== "/") {
          try {
            module.FS.mkdirTree(dir);
          } catch (_) {
            // already exists
          }
        }
        module.FS.writeFile(virtualPath, bytes);
      }
      const exitCode = module.callMain(args);
      return { exitCode, stdout, stderr };
    },
  };
}

// Convenience: run `tshark -r <pcap> -T json` on the given bytes and return
// the parsed array. Fresh module per call so state doesn't leak between runs.
async function analyze(pcapBytes, { wasmEntry, extraArgs = [] } = {}) {
  const runner = await createRunner({ wasmEntry });
  const input = "/data/in.pcap";
  const { exitCode, stdout, stderr } = runner.run(
    ["-r", input, "-T", "json", "-n", ...extraArgs],
    { [input]: pcapBytes },
  );
  if (exitCode !== 0) {
    const err = new Error(
      `tshark exited with code ${exitCode}: ${stderr.trim() || "(no stderr)"}`,
    );
    err.exitCode = exitCode;
    err.stderr = stderr;
    throw err;
  }
  return { frames: JSON.parse(stdout), stdout, stderr };
}

module.exports = { createRunner, analyze };

if (require.main === module) {
  const pcapPath =
    process.argv[2] || path.join(__dirname, "..", "samples", "dhcp.pcap");
  const bytes = fs.readFileSync(pcapPath);
  analyze(bytes)
    .then(({ frames }) => {
      console.log(`frames: ${frames.length}`);
      for (const frame of frames) {
        const layers = frame._source?.layers || {};
        const frameNo = layers.frame?.["frame.number"];
        const proto = layers.frame?.["frame.protocols"];
        console.log(`  #${frameNo} ${proto}`);
      }
    })
    .catch((err) => {
      console.error("analyze failed:", err.message);
      process.exit(1);
    });
}
