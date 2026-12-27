// Thin Promise-based client over the Worker RPC boundary.
//
// The consumer is responsible for creating the Worker (browser `Worker`,
// Node `worker_threads.Worker`, or anything else that implements the
// MessagePort subset we use). This keeps the client environment-neutral.

import type {
  AnalyzeRequest,
  AnalyzeResult,
  CompleteFieldResult,
  FollowStreamResult,
  HexToPcapRequest,
  FrameDetail,
  HexToPcapResult,
  InitResult,
  ListFramesRequest,
  ListFramesResult,
  LuaScripts,
  OpenSessionRequest,
  OpenSessionResult,
  ReadObjectResult,
  Request,
  Response,
  RpcError,
  RunTsharkRequest,
  RunTsharkResult,
  SessionHandle,
  Statistics,
  StreamReference,
} from "../rpc_schema";

// Minimum surface the client needs. Both browser Worker and Node's
// worker_threads.MessagePort satisfy this.
export interface MessagePortLike {
  postMessage(value: unknown): void;
  addEventListener?(
    type: "message",
    listener: (event: { data: unknown }) => void,
  ): void;
  removeEventListener?(
    type: "message",
    listener: (event: { data: unknown }) => void,
  ): void;
  on?(event: "message", listener: (data: unknown) => void): void;
  off?(event: "message", listener: (data: unknown) => void): void;
  terminate?(): Promise<number> | void;
}

export type AnalyzeOptions = Omit<AnalyzeRequest["params"], "pcap">;
export type HexToPcapOptions = Omit<HexToPcapRequest["params"], "hex">;

export type OpenSessionOptions = Omit<OpenSessionRequest["params"], "pcap">;
export type ListFramesOptions = Omit<ListFramesRequest["params"], "session">;

export interface Client {
  init(): Promise<InitResult>;
  hexToPcap(hex: string, options?: HexToPcapOptions): Promise<HexToPcapResult>;
  analyze(pcap: Uint8Array, options?: AnalyzeOptions): Promise<AnalyzeResult>;
  /** Read a capture once, then list and dissect its frames on demand. */
  openSession(
    pcap: Uint8Array,
    options?: OpenSessionOptions,
  ): Promise<OpenSessionResult>;
  listFrames(
    session: SessionHandle,
    options?: ListFramesOptions,
  ): Promise<ListFramesResult>;
  getFrame(session: SessionHandle, index: number): Promise<FrameDetail>;
  /** Conversations, protocols, expert information and transferred files. */
  getStatistics(
    session: SessionHandle,
    displayFilter?: string,
  ): Promise<Statistics>;
  /** What the two sides of a connection sent. */
  followStream(
    session: SessionHandle,
    stream: StreamReference,
  ): Promise<FollowStreamResult>;
  readObject(session: SessionHandle, object: string): Promise<ReadObjectResult>;
  /** Names that a display filter can use, for a prefix of them. */
  completeField(
    session: SessionHandle,
    prefix: string,
  ): Promise<CompleteFieldResult>;
  closeSession(session: SessionHandle): Promise<void>;
  /** Run a tshark command line. */
  runTshark(
    args: string[],
    files?: RunTsharkRequest["params"]["files"],
    luaScripts?: LuaScripts,
  ): Promise<RunTsharkResult>;
  terminate(): Promise<void>;
}

export class RpcCallError extends Error {
  readonly code: number;
  readonly data?: unknown;
  constructor(err: RpcError) {
    super(err.message);
    this.name = "RpcCallError";
    this.code = err.code;
    this.data = err.data;
  }
}

export function createClient(port: MessagePortLike): Client {
  const pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: unknown) => void }
  >();
  let nextId = 1;

  const onMessage = (data: unknown) => {
    const res = data as Response;
    if (!res || typeof (res as { id: unknown }).id !== "number") return;
    const slot = pending.get(res.id);
    if (!slot) return;
    pending.delete(res.id);
    if (res.ok) slot.resolve(res.result);
    else slot.reject(new RpcCallError(res.error));
  };

  // Bridge both styles. Browser Worker exposes addEventListener; Node's
  // MessagePort exposes EventEmitter-style on/off. Keep a reference to the
  // registered listener so terminate() can detach it — callers that reuse
  // a MessagePort without terminating the Worker shouldn't leak listeners
  // or keep the pending Map alive longer than needed.
  let detach: () => void;
  if (port.addEventListener) {
    const browserListener = (e: { data: unknown }) => onMessage(e.data);
    port.addEventListener("message", browserListener);
    detach = () => port.removeEventListener?.("message", browserListener);
  } else if (port.on) {
    port.on("message", onMessage);
    detach = () => port.off?.("message", onMessage);
  } else {
    throw new Error("port has neither addEventListener nor on");
  }

  function call<TResult>(method: Request["method"], params?: unknown): Promise<TResult> {
    const id = nextId++;
    const req = { id, method, params } as Request;
    return new Promise<TResult>((resolve, reject) => {
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      port.postMessage(req);
    });
  }

  return {
    init: () => call<InitResult>("init"),
    hexToPcap: (hex, options) =>
      call<HexToPcapResult>("hexToPcap", { ...options, hex }),
    analyze: (pcap, options) =>
      call<AnalyzeResult>("analyze", { ...options, pcap }),
    openSession: (pcap, options) =>
      call<OpenSessionResult>("openSession", { ...options, pcap }),
    listFrames: (session, options) =>
      call<ListFramesResult>("listFrames", { ...options, session }),
    getFrame: (session, index) =>
      call<FrameDetail>("getFrame", { session, index }),
    getStatistics: (session, displayFilter) =>
      call<Statistics>("getStatistics", { session, displayFilter }),
    followStream: (session, stream) =>
      call<FollowStreamResult>("followStream", { session, stream }),
    readObject: (session, object) =>
      call<ReadObjectResult>("readObject", { session, object }),
    completeField: (session, prefix) =>
      call<CompleteFieldResult>("completeField", { session, prefix }),
    runTshark: (args, files, luaScripts) =>
      call<RunTsharkResult>("runTshark", { args, files, luaScripts }),
    closeSession: (session) => call<void>("closeSession", { session }),
    terminate: async () => {
      detach();
      for (const { reject } of pending.values()) {
        reject(new Error("client terminated before response"));
      }
      pending.clear();
      const p = port.terminate?.();
      if (p && typeof (p as Promise<unknown>).then === "function") await p;
    },
  };
}
