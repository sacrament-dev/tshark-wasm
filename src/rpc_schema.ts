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
  | GetStatisticsRequest
  | FollowStreamRequest
  | ReadObjectRequest
  | CompleteFieldRequest
  | CloseSessionRequest
  | RunTsharkRequest;

export interface InitRequest {
  id: number;
  method: "init";
  params?: {
    preferences?: Record<string, string>;
  };
}

/**
 * Dissectors and other scripts in Lua, by file name. They are loaded like the
 * files in Wireshark's personal plugin folder: all `.lua` files, in the order
 * of their names. One script can `require` another, and a folder with an
 * `init.lua` counts as one script.
 *
 * A script can read and write the files of the program that loads it, but it
 * has no access to the page, the network, or the user's files.
 */
export type LuaScripts = Record<string, string>;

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
    luaScripts?: LuaScripts;
  };
}

export interface OpenSessionRequest {
  id: number;
  method: "openSession";
  params: {
    pcap: Uint8Array;
    /** Wireshark preferences, e.g. { "tcp.check_checksum": "TRUE" }. */
    preferences?: Record<string, string>;
    luaScripts?: LuaScripts;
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

export interface GetStatisticsRequest {
  id: number;
  method: "getStatistics";
  params: { session: SessionHandle; displayFilter?: string };
}

export interface FollowStreamRequest {
  id: number;
  method: "followStream";
  /** One of the `streams` of a frame. */
  params: { session: SessionHandle; stream: StreamReference };
}

export interface ReadObjectRequest {
  id: number;
  method: "readObject";
  /** `object` is an `id` from the `objects` of the newest statistics. */
  params: { session: SessionHandle; object: string };
}

export interface CompleteFieldRequest {
  id: number;
  method: "completeField";
  /** The start of a protocol or field name, e.g. "tcp.fl". */
  params: { session: SessionHandle; prefix: string };
}

export interface CloseSessionRequest {
  id: number;
  method: "closeSession";
  params: { session: SessionHandle };
}

/** Runs tshark itself, for a user who types its command line. */
export interface RunTsharkRequest {
  id: number;
  method: "runTshark";
  params: {
    args: string[];
    /** Put into the working directory, by file name. */
    files?: Record<string, Uint8Array>;
    luaScripts?: LuaScripts;
  };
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
  /**
   * What the Lua scripts printed until the capture was open, and why a script
   * could not be loaded. One that fails doesn't stop the others. An error that
   * a dissector has with a packet is in the `tree` of that packet instead, as
   * "_ws.lua.error".
   */
  luaMessages: string[];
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
  /** The conversations this frame belongs to that can be followed. */
  streams: StreamReference[];
}

export interface StreamReference {
  /** What to read, e.g. "TCP" for the raw bytes, or "HTTP". */
  protocol: string;
  displayFilter: string;
  /** For protocols that put many streams on one connection. */
  subStream?: number;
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

export interface Statistics {
  conversations: Record<ConversationProtocol, Conversation[]>;
  /** How often each protocol occurs, nested like the headers of a packet. */
  protocols: ProtocolStatistics[];
  /** What Wireshark finds worth a look, e.g. retransmissions. */
  expert: ExpertEntry[];
  /** Files that were transferred, e.g. over HTTP. */
  objects: CapturedObject[];
}

export type ConversationProtocol =
  | "ethernet"
  | "ipv4"
  | "ipv6"
  | "tcp"
  | "udp";

export interface Conversation {
  a: StreamEndpoint;
  b: StreamEndpoint;
  aToB: { frames: number; bytes: number };
  bToA: { frames: number; bytes: number };
  /** Seconds since the first frame of the capture. */
  start: number;
  /** In seconds. */
  duration: number;
  displayFilter: string;
}

export interface StreamEndpoint {
  address: string;
  port?: number;
}

export interface ProtocolStatistics {
  name: string;
  frames: number;
  bytes: number;
  children?: ProtocolStatistics[];
}

export interface ExpertEntry {
  frame: number;
  /** "Chat", "Note", "Warning" or "Error", and "Comment" for a comment. */
  severity: string;
  group: string;
  protocol: string;
  message: string;
}

export interface CapturedObject {
  id: string;
  frame: number;
  host: string;
  /** Content type, as the server sent it. */
  type: string;
  name: string;
  /** In bytes. */
  size: number;
}

export interface FollowStreamResult {
  client: StreamEndpoint;
  server: StreamEndpoint;
  chunks: StreamChunk[];
}

export interface StreamChunk {
  frame: number;
  sender: "client" | "server";
  data: Uint8Array;
}

export interface ReadObjectResult {
  data: Uint8Array;
}

export interface CompleteFieldResult {
  fields: { name: string; description: string }[];
}

export interface RunTsharkResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  /** Files that tshark wrote into the working directory. */
  files: Record<string, Uint8Array>;
}
