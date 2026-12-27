# Worker

Answers the requests in `../rpc_schema.ts`, in a Web Worker or in Node's
`worker_threads`.

- `browser.ts` and `index.ts` are the entry points for the two environments.
  They load the binaries, and `core.ts` does the rest of the setup.
- `dispatcher.ts` maps a request to a call, and errors to error responses.
- `program.ts` compiles a binary once and runs it in fresh instances, with the
  Lua scripts in its plugin folder.
- `tshark-session.ts` answers `init`, `hexToPcap`, `analyze` and `runTshark`
  with `tshark` and `text2pcap`, one run per call.
- `capture-store.ts` answers the session requests with one running `sharkd`
  (`sharkd.ts`). `sharkd-frames.ts` and `sharkd-statistics.ts` translate
  what it returns.
