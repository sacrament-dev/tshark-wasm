import type { WasmProgram } from "./program";
import type { TsharkModule } from "./tshark-types";

type SharkdResponse =
  | { result: unknown }
  | { error: { code: number; message: string } };

export class SharkdError extends Error {}

/**
 * A running sharkd, Wireshark's JSON-RPC server for reading one capture many
 * times. Its main() only sets things up here; every request is then a direct
 * call (see sharkd_wasm_request in the Wireshark patch) that answers on
 * stdout before it returns.
 */
export class Sharkd {
  private constructor(
    private readonly module: TsharkModule,
    private readonly output: string[],
  ) {}

  static async start(
    program: WasmProgram,
    preferences: Record<string, string> = {},
  ): Promise<Sharkd> {
    const output: string[] = [];
    const module = await program.instantiate({
      print: (line) => output.push(line),
      printErr: () => {},
    });
    module.callMain(["-"]);
    const sharkd = new Sharkd(module, output);
    for (const [name, value] of Object.entries(preferences)) {
      sharkd.request("setconf", { name, value });
    }
    return sharkd;
  }

  /** Replaces the capture that was open before. */
  load(pcap: Uint8Array): void {
    const file = "/capture";
    this.module.FS.writeFile(file, pcap);
    this.request("load", { file });
  }

  request<T>(
    method: string,
    params: Record<string, string | number | boolean | undefined> = {},
  ): T {
    this.output.length = 0;
    const json = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
    this.module.ccall("sharkd_wasm_request", null, ["string"], [json]);
    const response = JSON.parse(this.output.join("\n")) as SharkdResponse;
    if ("error" in response) throw new SharkdError(response.error.message);
    return response.result as T;
  }
}
