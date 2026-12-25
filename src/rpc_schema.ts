// JSON-RPC schema for the tshark-wasm Worker boundary.
//
// This is the sole contract between the FE (any license) and the GPLv2
// WASM worker. Keep it:
//   - Serialization-friendly (structured clone only — no functions, no
//     SharedArrayBuffer, no transferables beyond ArrayBuffer payloads).
//   - Implementation-agnostic (no tshark CLI leakage). Callers describe
//     the analysis they want, not how tshark should produce it.
//   - Append-only where possible; bump `protocolVersion` on breaking change.

export const PROTOCOL_VERSION = 1;

// ---------------------------------------------------------------------------
// Requests (FE -> Worker)
// ---------------------------------------------------------------------------

export type Request =
  | InitRequest
  | HexToPcapRequest
  | AnalyzeRequest
  | OpenSessionRequest
  | ListFramesRequest
  | GetFrameRequest
  | CloseSessionRequest;

export interface InitRequest {
  id: number;
  method: "init";
  params?: {
    preferences?: Record<string, string>;
  };
}

export interface HexToPcapRequest {
  id: number;
  method: "hexToPcap";
  params: {
    /** Whitespace-separated hex bytes of a single packet, e.g. "08 00 27 b3". */
    hex: string;
    linkType?: number; // defaults to 1 (Ethernet)
  };
}

export interface AnalyzeRequest {
  id: number;
  method: "analyze";
  params: {
    pcap: Uint8Array;
    displayFilter?: string;
    /** Wireshark preferences, e.g. { "tcp.check_checksum": "TRUE" }. */
    preferences?: Record<string, string>;
    /** Defaults to ["json"]. Each entry costs one dissection run. */
    output?: Array<"json" | "text" | "tree">;
    /** Add the `*_raw` entries ([hex, offset, length, bitmask, type]) to the
     *  JSON output. Off by default because it roughly doubles its size. */
    rawFields?: boolean;
    /** Resolve names the way tshark does by default (MAC vendor prefixes).
     *  Off by default. */
    resolveNames?: boolean;
  };
}

export interface OpenSessionRequest {
  id: number;
  method: "openSession";
  params: {
    pcap: Uint8Array;
    /** Wireshark preferences, e.g. { "tcp.check_checksum": "TRUE" }. */
    preferences?: Record<string, string>;
  };
}

export interface ListFramesRequest {
  id: number;
  method: "listFrames";
  params: {
    session: SessionHandle;
    displayFilter?: string;
    skip?: number;
    limit?: number;
  };
}

export interface GetFrameRequest {
  id: number;
  method: "getFrame";
  params: {
    session: SessionHandle;
    /** Frame number, starting at 1. */
    index: number;
  };
}

export interface CloseSessionRequest {
  id: number;
  method: "closeSession";
  params: { session: SessionHandle };
}

// ---------------------------------------------------------------------------
// Responses (Worker -> FE)
// ---------------------------------------------------------------------------

export type Response =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: RpcError };

export interface RpcError {
  code: number;
  message: string;
  data?: unknown;
}

// ---------------------------------------------------------------------------
// Result shapes
// ---------------------------------------------------------------------------

export interface InitResult {
  protocolVersion: number;
  wiresharkVersion: string;
}

export interface HexToPcapResult {
  /** Capture file bytes, ready to pass back as `analyze`'s `pcap`. */
  pcap: Uint8Array;
}

export interface AnalyzeResult {
  json?: unknown;
  text?: string;
  tree?: FrameDetail[];
  summary: {
    frames: number;
    protocols: string[];
  };
}

/** Names the open capture. A worker holds one at a time: opening another one
 *  closes it, and calls with its old handle then fail. */
export type SessionHandle = string;

export interface OpenSessionResult {
  session: SessionHandle;
  frames: number;
}

export interface ListFramesResult {
  frames: FrameSummary[];
  /** How many frames match the display filter, before `skip` and `limit`. */
  total: number;
}

/** One row of Wireshark's packet list. */
export interface FrameSummary {
  /** Frame number in the capture, starting at 1. */
  index: number;
  /** Seconds since the first frame. */
  time: string;
  source: string;
  destination: string;
  protocol: string;
  length: number;
  info: string;
  /** Wireshark's coloring rules, as "rrggbb". */
  background?: string;
  foreground?: string;
}

export interface FrameDetail {
  index: number;
  /** The frame's bytes come first. Reassembled, decrypted or decompressed
   *  data follows. */
  sources: ByteSource[];
  /** Top-level entries: the frame itself, then one per protocol layer. */
  tree: ProtocolNode[];
}

export interface ByteSource {
  name: string;
  hex: string;
}

export interface ProtocolNode {
  /** Field name, e.g. "ip.src". Empty for plain text entries. */
  name: string;
  /** The line Wireshark shows. */
  label: string;
  /** Field value as a display filter writes it. */
  value?: string;
  protocol?: true;
  /** Calculated by Wireshark, not found in the bytes. */
  generated?: true;
  severity?: string;
  bytes?: { source: number; offset: number; length: number };
  children?: ProtocolNode[];
}
