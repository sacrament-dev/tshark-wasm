# Bindings (C++ Embind layer)

Future home of the Embind wrapper that exposes `epan` / `wiretap` directly,
bypassing `tshark`'s `main()`. Scaffold only — lands in M6.

Expected files:

- `dissect_session.cc` — mirrors Wiregasm's `DissectSession`: `load(pcap)`,
  `getFrames(filter, skip, limit)`, `getFrame(n)`.
- `analyze.cc` — high-level `analyze(pcap, opts)` that maps to
  `AnalyzeResult` in `src/rpc_schema.ts`.
- `CMakeLists.txt` — integrates with the top-level Wireshark build to pick up
  libwireshark/libwiretap/libwsutil archives.

Until this exists, the worker uses `callMain(['-T', 'json', '-V', '-r', ...])`
on the `tshark` binary target produced by `scripts/build-wireshark.sh`.
