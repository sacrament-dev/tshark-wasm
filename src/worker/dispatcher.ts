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
  try {
    switch (req.method) {
      case "init":
        return ok(req.id, await handleInit(session));
      case "analyze":
        return ok(req.id, await handleAnalyze(req.params.pcap, session));
      case "hexToPcap":
      case "openSession":
      case "listFrames":
      case "getFrame":
      case "closeSession":
        return err(req.id, {
          code: RPC_ERROR.NotImplemented,
          message: `method '${req.method}' not implemented in M3.1`,
        });
      default:
        return err((req as { id: number }).id, {
          code: RPC_ERROR.MethodNotFound,
          message: `unknown method '${(req as { method: string }).method}'`,
        });
    }
  } catch (e) {
    return err(req.id, toRpcError(e));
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
