#!/usr/bin/env node
// Smoke test for the M1 milestone: load tshark.wasm, invoke `tshark -v` and
// verify the version banner comes back.

const path = require("path");

const artifact = process.argv[2] || path.join(
  __dirname,
  "..",
  "build",
  "wireshark",
  "run",
  "tshark.js",
);

const createTshark = require(artifact);

let captured = "";
createTshark({
  print: (line) => {
    captured += line + "\n";
    process.stdout.write(line + "\n");
  },
  printErr: (line) => {
    process.stderr.write(line + "\n");
  },
})
  .then((m) => {
    const code = m.callMain(["-v"]);
    if (code !== 0) {
      console.error(`\n[FAIL] exit code ${code}`);
      process.exit(1);
    }
    if (!/TShark \(Wireshark\)/.test(captured)) {
      console.error("\n[FAIL] version banner not found in stdout");
      process.exit(1);
    }
    console.log("\n[PASS] tshark.wasm responded with a version banner");
  })
  .catch((err) => {
    console.error("[FAIL]", err.message || err);
    process.exit(1);
  });
