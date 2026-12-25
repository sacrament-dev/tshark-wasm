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
  params: { pcap: Uint8Array };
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
  params: { session: SessionHandle; index: number };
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

export type SessionHandle = string;

export interface FrameSummary {
  index: number;
  timestamp: number; // seconds since epoch, float
  protocol: string;
  info: string;
  length: number;
}

export interface FrameDetail {
  index: number;
  summary: FrameSummary;
  tree: ProtocolNode;
}

export interface ProtocolNode {
  name: string;
  label?: string;
  value?: string;
  bytes?: { offset: number; length: number };
  children?: ProtocolNode[];
}
