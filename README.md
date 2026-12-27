# tshark-wasm

[Wireshark](https://www.wireshark.org/)'s `tshark` and `sharkd`, compiled to
WebAssembly. They dissect packets in the browser or in Node.js, without a
server. https://pcaparium.sacrament.dev runs on it.

- **Always the newest Wireshark.** A workflow looks for a new stable version
  every night, builds it, compares it with a native build, and publishes it as
  a [release](https://github.com/sacrament-dev/tshark-wasm/releases). Nobody
  has to do anything. See [Nightly builds](#nightly-builds).
- **Ready to use.** A release holds the `.wasm` files and a Web Worker that
  answers messages, so you don't have to build anything.
- **Its own program.** The worker keeps Wireshark's GPL code out of your
  bundle. See [License](#license).

## Quick start

Download the newest release and put it where your site can serve it:

```bash
gh release download --repo sacrament-dev/tshark-wasm --pattern '*.tar.gz'
mkdir -p public/tshark
tar -xzf tshark-wasm-*.tar.gz -C public/tshark
```

Then start the worker and send it messages:

```js
const worker = new Worker("/tshark/dist/worker/browser.js", { type: "module" });
let nextId = 1;

function call(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    worker.addEventListener("message", function listen({ data }) {
      if (data.id !== id) return;
      worker.removeEventListener("message", listen);
      if (data.ok) resolve(data.result);
      else reject(new Error(data.error.message));
    });
    worker.postMessage({ id, method, params });
  });
}

const response = await fetch("/capture.pcap");
const pcap = new Uint8Array(await response.arrayBuffer());
const { session, frames } = await call("openSession", { pcap });
const { tree } = await call("getFrame", { session, index: 1 });
console.log(`${frames} packets`, tree);
```

The worker loads `../wasm/*.wasm.gz` when it first needs them, about 21 MB
each, and unpacks them itself. Serve them without a `Content-Encoding` header.
The worker has to come from the same origin as the page.

`gh release download <tag>` gets a certain version. The tag of a release is the
Wireshark version, such as `v5.0.1`. If this repository changed and Wireshark
did not, the tag gets a number: `v5.0.1-2`.

## Nightly builds

`.github/workflows/nightly.yml` runs at 3:23 and 6:23 in Japan (18:23 and 21:23
UTC). The second run is there because GitHub sometimes delays or skips one. If
Wireshark has a stable version without a release here, the workflow:

1. switches to that version, and checks that our patch still applies
2. builds it for WebAssembly, and for the build machine without the patch
3. compares the output of the two for `samples/packets.json`
4. publishes `tshark-wasm-<tag>.tar.gz`, with `dist/` and `LICENSE`

Otherwise it stops after a few seconds. If a step fails, it opens an issue and
skips that version until the issue is closed.

The tag of a release holds the exact source it was built from. `main` stays on
its own version until you merge the tag.

To publish a release after a change to this repository, start the workflow by
hand:

```bash
gh workflow run nightly.yml                          # the newest Wireshark
gh workflow run nightly.yml -f wireshark_tag=v5.0.1  # another version
```

GitHub turns off the schedule of a public repository after 60 days without
activity. To turn it on again:

```bash
gh workflow enable nightly.yml
```

## API

`src/rpc_schema.ts` describes every message. The examples below use
`createClient` from `src/client/`, which wraps the messages in functions with
the same names. It is under the GPL too, so write your own, like `call` above,
if your code must not be.

```ts
const client = createClient(worker);
```

### Sessions

A session reads a capture once, and dissects frames when asked:

```ts
const { session, frames } = await client.openSession(pcapBytes);
const page = await client.listFrames(session, {
  displayFilter: "dns",
  skip: 0,
  limit: 200,
}); // page.frames, page.total
const { sources, tree } = await client.getFrame(session, 1);
```

`tree` has every protocol layer in packet order, so an IP header inside another
IP header is a separate entry. `bytes` says where a field is: `source` is an
index into `sources`, where `0` is the frame itself.

A session also answers questions about the whole capture:

```ts
const { streams } = await client.getFrame(session, 1);
const {
  client: a,
  server: b,
  chunks,
} = await client.followStream(session, streams[0]);
const { conversations, protocols, expert, objects } =
  await client.getStatistics(session, "tcp"); // the display filter is optional
const { data } = await client.readObject(session, objects[0].id);
const { fields } = await client.completeField(session, "tcp.fl");
```

Sessions run on `sharkd`, Wireshark's own server for user interfaces. A worker
holds one capture at a time. Opening another one closes it.

### Command line

`runTshark` runs `tshark` with the arguments that a user typed, in a folder
that holds only the given files. Files that it writes come back in `files`:

```ts
const { stdout, stderr, exitCode, files } = await client.runTshark(
  ["-r", "a.pcap", "-Y", "dns", "-w", "dns.pcap"],
  { "a.pcap": pcapBytes },
);
```

### Dissectors in Lua

`openSession`, `analyze` and `runTshark` take `luaScripts`, the text of each
script by file name. Wireshark loads them like the files in its plugin folder:

```ts
const { session, luaMessages } = await client.openSession(pcapBytes, {
  luaScripts: { "tank.lua": source },
});
const { stdout } = await client.runTshark(["-r", "a.pcap"], files, luaScripts);
```

`samples/lua/tank.lua` is an example. [Wireshark's
documentation](https://www.wireshark.org/docs/wsdg_html_chunked/wsluarm.html)
describes the functions.

- `luaMessages` has what the scripts printed until the capture was open, and
  why a script could not be loaded. One that fails doesn't stop the others.
- If a dissector fails for a packet, the `tree` of that packet has a
  "\_ws.lua.error" with the reason and the line of the script.
- A script has no access to the page, the network or the files of the user. It
  sees only the files in the memory of the program that loaded it, which are
  the capture and the ones that you gave to `runTshark`.
- A script with an endless loop blocks the worker. Only `worker.terminate()`
  stops it, so offer that to your users, and start a new worker.

The page decides which scripts run. Don't take them from a link or a capture
without asking: a script can show anything it likes as the content of a packet.

### One-off runs

```ts
const { pcap } = await client.hexToPcap("08 00 27 b3 ...");
const { json, text } = await client.analyze(pcap, {
  output: ["json", "text"], // like tshark's -T json and -V
  rawFields: true, // the *_raw byte offsets, like -x
  preferences: { "tcp.check_checksum": "TRUE" },
});
```

`analyze`, `hexToPcap` and `runTshark` start a fresh instance every time,
because `tshark` can't run twice in one. The binaries are downloaded and
compiled only once per worker.

## Building it yourself

You need Docker, or the packages listed in `docker/build.Dockerfile` with the
emsdk and meson versions from `deps/versions.env`.

```bash
git submodule update --init --depth 1
make docker-image
make shell

# in the container
make deps       # GLib, PCRE2, c-ares, libgcrypt and others
make wireshark  # tshark, sharkd and text2pcap
npm install
make js         # the worker and the client, in dist/
```

An empty build takes about 11 minutes on 4 cores.
[docs/building.md](./docs/building.md) has the details: what is in `dist/`,
how to change the Wireshark version by hand, sizes, speed, and why the build is
the way it is.

## Checks

```bash
make smoke          # Node.js
make smoke-browser  # Chromium, after `npx playwright install chromium`
npm run complexity  # needs cccc, from `scripts/install_cccc.sh`
```

- `smoke-cli` runs `tshark` on `samples/dhcp.pcap`.
- `smoke-worker` sends every kind of message to the worker.
- `smoke-parity` compares the JSON, the text and the session tree of every
  packet in `samples/packets.json` with what a native `tshark` of the same
  version printed. After a change of the version, record that again with
  `node scripts/smoke-parity.js --record`. This needs the matching `text2pcap`
  and `tshark` on `PATH`.

[cccc](https://github.com/moznion/cccc) limits the cognitive complexity of each
function, with the settings in `cccc.toml`. When a function goes over the
limit, split it into helpers instead of raising the limit.

## Related

- Pcaparium: the web page at https://pcaparium.sacrament.dev.
- [good-tools/wiregasm](https://github.com/good-tools/wiregasm): earlier work
  on Wireshark in WebAssembly. Many of our patches come from it.

## License

This repository is licensed under the GNU General Public License, version 2 or
(at your option) any later version, like Wireshark itself.
[LICENSE](./LICENSE) has the full text.

Whoever serves the built `.wasm` files to others distributes Wireshark, and has
to offer the source that goes with them: this repository at the commit they
were built from, the Wireshark tag in `vendor/wireshark`, and the libraries
listed in `deps/versions.env`. The libraries have licenses of their own.

### Using it from code that is not under the GPL

The worker is a program of its own, and a page talks to it only through
`postMessage`. To keep it that way:

- Load the worker from a URL at runtime. Don't import it with a bundler.
- Import nothing but types from this repository. `createClient` is under the
  GPL as well, because it is part of the same source.

This is not legal advice.
