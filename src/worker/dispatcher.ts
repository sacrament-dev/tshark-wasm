import {
  type AnalyzeResult,
  type InitResult,
  type Request,
  type Response,
  type RpcError,
  PROTOCOL_VERSION,
} from "../rpc_schema";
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

export async function handle(req: Request, session: TsharkSession): Promise<Response> {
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
        return ok(id, await handleAnalyze(req.params.pcap, session));
      case "hexToPcap":
      case "openSession":
      case "listFrames":
      case "getFrame":
      case "closeSession":
        return err(id, {
          code: RPC_ERROR.NotImplemented,
          message: `method '${req.method}' not implemented in M3.1`,
        });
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

async function handleAnalyze(
  pcap: Uint8Array,
  session: TsharkSession,
): Promise<AnalyzeResult> {
  const { frames } = await session.analyze(pcap);
  const protocolsSet = new Set<string>();
  for (const f of frames) {
    const raw = (f as { _source?: { layers?: { frame?: Record<string, string> } } })
      ._source?.layers?.frame?.["frame.protocols"];
    if (typeof raw === "string") {
      for (const p of raw.split(":")) protocolsSet.add(p);
    }
  }
  return {
    json: frames,
    summary: {
      frames: frames.length,
      protocols: [...protocolsSet].sort(),
    },
  };
}

function ok(id: number, result: unknown): Response {
  return { id, ok: true, result };
}

function err(id: number, error: RpcError): Response {
  return { id, ok: false, error };
}

function toRpcError(e: unknown): RpcError {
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
