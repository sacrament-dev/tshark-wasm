import type { LuaScripts } from "../rpc_schema";
import { PLUGINS, type WasmProgram } from "./program";
import type { TsharkModule } from "./tshark-types";

type SharkdResponse =
  | { result: unknown }
  | { error: { code: number; message: string } };

export class SharkdError extends Error {}

/** sharkd prints this when it is ready for requests. */
const GREETING = "Hello in child.";
/** What sharkd prints without any scripts. */
const OWN_MESSAGE = /^(Hello in child\.$|load: filename=\/capture,)/;
/** A script can print something for each of many packets. */
const MAX_MESSAGES = 1000;

/**
 * A running sharkd, Wireshark's JSON-RPC server for reading one capture many
 * times. Its main() only sets things up here; every request is then a direct
 * call (see sharkd_wasm_request in the Wireshark patch).
 */
export class Sharkd {
  private stopped = false;

  private constructor(
    private readonly module: TsharkModule,
    /** What was printed since the last `takeMessages`. */
    private readonly messages: string[],
  ) {}

  static async start(
    program: WasmProgram,
    preferences: Record<string, string> = {},
    luaScripts: LuaScripts = {},
  ): Promise<Sharkd> {
    const messages: string[] = [];
    const print = (line: string) => {
      if (messages.length < MAX_MESSAGES) messages.push(line);
    };
    const module = await program.instantiate(
      { print, printErr: print },
      luaScripts,
    );
    module.callMain(["-"]);
    const sharkd = new Sharkd(module, messages);
    // A script can end the program, for example with os.exit().
    if (!messages.includes(GREETING)) throw sharkd.stop("while starting");
    for (const [name, value] of Object.entries(preferences)) {
      sharkd.request("setconf", { name, value });
    }
    return sharkd;
  }

  /** It can't answer any more. */
  get hasStopped(): boolean {
    return this.stopped;
  }

  /** What Lua scripts printed, and Wireshark about them. Forgets it, too. */
  takeMessages(): string[] {
    return this.messages
      .splice(0)
      .filter((line) => !OWN_MESSAGE.test(line))
      .map((line) => line.replaceAll(`${PLUGINS}/`, ""));
  }

  /** Replaces the capture that was open before. */
  load(pcap: Uint8Array): void {
    const file = "/capture";
    this.messages.length = 0;
    this.module.FS.writeFile(file, pcap);
    this.request("load", { file });
  }

  request<T>(
    method: string,
    params: Record<string, string | number | boolean | undefined> = {},
  ): T {
    const json = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
    const response = JSON.parse(this.call(json)) as SharkdResponse;
    if ("error" in response) throw new SharkdError(response.error.message);
    return response.result as T;
  }

  private call(request: string): string {
    if (this.stopped) throw new SharkdError("Wireshark has stopped");
    try {
      return this.module.ccall(
        "sharkd_wasm_request",
        "string",
        ["string"],
        [request],
      );
    } catch (e) {
      // It ended itself, crashed, or ran out of memory.
      throw this.stop(`(${e instanceof Error ? e.message : String(e)})`);
    }
  }

  private stop(when: string): SharkdError {
    this.stopped = true;
    return new SharkdError(
      [`Wireshark stopped ${when}`, ...this.takeMessages()].join("\n"),
    );
  }
}
