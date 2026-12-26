import {
  type AnalyzeRequest,
  type AnalyzeResult,
  type HexToPcapRequest,
  type HexToPcapResult,
  type InitResult,
  type Request,
  type Response,
  type RpcError,
  PROTOCOL_VERSION,
} from "../rpc_schema";
import { type CaptureStore, UnknownSessionError } from "./capture-store";
import { SharkdError } from "./sharkd";
import type { TsharkSession } from "./tshark-session";

// JSON-RPC-ish error codes. Mirror the spaces reserved by JSON-RPC 2.0 for
// our own semantics.
export const RPC_ERROR = {
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
  // Domain-specific
  TsharkFailed: -32000,
  NotImplemented: -32001,
} as const;

export async function handle(
  req: Request,
  session: TsharkSession,
  captures: CaptureStore,
): Promise<Response> {
  // Validate the RPC envelope before dispatch. The TypeScript types say id is
  // a number and method is a string, but untrusted senders can break that.
  // Falling back to `id = 0` for malformed requests means the client still
  // gets a well-formed error back instead of silently hanging.
  const id = typeof (req as { id?: unknown })?.id === "number" ? req.id : 0;
  const method = (req as { method?: unknown })?.method;
  if (typeof method !== "string") {
    return err(id, {
      code: RPC_ERROR.InvalidParams,
      message: `malformed request: method must be a string, got ${typeof method}`,
    });
  }

  try {
    switch (req.method) {
      case "init":
        return ok(id, await handleInit(session));
      case "analyze":
        return ok(id, await handleAnalyze(req.params, session));
      case "hexToPcap":
        return ok(id, await handleHexToPcap(req.params, session));
      case "openSession":
        return ok(id, await captures.open(req.params));
      case "listFrames":
        return ok(id, captures.listFrames(req.params));
      case "getFrame":
        return ok(id, captures.getFrame(req.params));
      case "getStatistics":
        return ok(id, captures.getStatistics(req.params));
      case "followStream":
        return ok(id, captures.followStream(req.params));
      case "readObject":
        return ok(id, captures.readObject(req.params));
      case "completeField":
        return ok(id, captures.completeField(req.params));
      case "runTshark":
        return ok(id, await session.run(req.params));
      case "closeSession":
        captures.close(req.params.session);
        return ok(id, null);
      default:
        return err(id, {
          code: RPC_ERROR.MethodNotFound,
          message: `unknown method '${method}'`,
        });
    }
  } catch (e) {
    return err(id, toRpcError(e));
  }
}

async function handleInit(session: TsharkSession): Promise<InitResult> {
  const wiresharkVersion = await session.wiresharkVersion();
  return { protocolVersion: PROTOCOL_VERSION, wiresharkVersion };
}

async function handleHexToPcap(
  params: HexToPcapRequest["params"],
  session: TsharkSession,
): Promise<HexToPcapResult> {
  return { pcap: await session.hexToPcap(params.hex, params.linkType) };
}

async function handleAnalyze(
  { pcap, output = ["json"], ...options }: AnalyzeRequest["params"],
  session: TsharkSession,
): Promise<AnalyzeResult> {
  if (output.includes("tree")) {
    throw new NotImplementedError("output 'tree' is not implemented yet");
  }

  const frames = output.includes("json")
    ? await session.json(pcap, options)
    : undefined;
  const text = output.includes("text")
    ? await session.text(pcap, options)
    : undefined;
  if (!frames && text === undefined) {
    throw new TypeError("output must name at least one format");
  }
  return {
    ...(frames && { json: frames }),
    ...(text !== undefined && { text }),
    summary: summarize(
      frames ? protocolsFromJson(frames) : protocolsFromText(text ?? ""),
    ),
  };
}

/** `frame.protocols` of every frame, e.g. "eth:ethertype:ip:udp:dhcp". */
function protocolsFromJson(frames: unknown[]): string[] {
  return frames.map((f) => {
    const raw = (f as { _source?: { layers?: { frame?: Record<string, string> } } })
      ._source?.layers?.frame?.["frame.protocols"];
    return typeof raw === "string" ? raw : "";
  });
}

function protocolsFromText(text: string): string[] {
  return Array.from(
    text.matchAll(/^ {4}\[Protocols in frame: (.*)\]$/gm),
    (match) => match[1]!,
  );
}

function summarize(frames: string[]): AnalyzeResult["summary"] {
  const protocols = new Set(frames.flatMap((f) => f.split(":")));
  protocols.delete("");
  return { frames: frames.length, protocols: [...protocols].sort() };
}

class NotImplementedError extends Error {}

function ok(id: number, result: unknown): Response {
  return { id, ok: true, result };
}

function err(id: number, error: RpcError): Response {
  return { id, ok: false, error };
}

function toRpcError(e: unknown): RpcError {
  if (e instanceof NotImplementedError) {
    return { code: RPC_ERROR.NotImplemented, message: e.message };
  }
  if (e instanceof UnknownSessionError) {
    return { code: RPC_ERROR.InvalidParams, message: e.message };
  }
  if (e instanceof SharkdError) {
    return { code: RPC_ERROR.TsharkFailed, message: e.message };
  }
  if (e instanceof Error) {
    const code =
      (e as { exitCode?: number }).exitCode !== undefined
        ? RPC_ERROR.TsharkFailed
        : RPC_ERROR.InternalError;
    return {
      code,
      message: e.message,
      data: { stderr: (e as { stderr?: string }).stderr },
    };
  }
  return { code: RPC_ERROR.InternalError, message: String(e) };
}
