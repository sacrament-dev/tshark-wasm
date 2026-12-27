import type {
  AnalyzeRequest,
  RunTsharkRequest,
  RunTsharkResult,
} from "../rpc_schema";
import { toHexdump } from "./hexdump";
import { WasmProgram, type RunResult } from "./program";

export interface TsharkSessionOptions {
  tshark: WasmProgram;
  text2pcap: WasmProgram;
}

export type AnalyzeOptions = Omit<AnalyzeRequest["params"], "pcap" | "output">;

const INPUT = "/data/in.pcap";
const WORKING_DIRECTORY = "/work";

export class TsharkSession {
  constructor(private readonly opts: TsharkSessionOptions) {}

  async wiresharkVersion(): Promise<string> {
    const { stdout } = await this.opts.tshark.run(["-v"]);
    const match = stdout.match(/TShark \(Wireshark\)\s+(\S+)/);
    if (!match) {
      throw new Error(`unable to parse Wireshark version from banner:\n${stdout}`);
    }
    return match[1]!;
  }

  /** Turn the hex bytes of one packet into a capture file. */
  async hexToPcap(hex: string, linkType = 1): Promise<Uint8Array> {
    const dump = "/data/in.txt";
    const output = "/data/out.pcap";
    const result = await this.opts.text2pcap.run(
      ["-l", String(linkType), dump, output],
      { files: { [dump]: new TextEncoder().encode(toHexdump(hex)) } },
    );
    assertSuccess("text2pcap", result);
    return result.module.FS.readFile(output);
  }

  /** Parsed `-T json` output, one entry per frame. */
  async json(pcap: Uint8Array, options: AnalyzeOptions = {}): Promise<unknown[]> {
    const args = ["-T", "json"];
    if (options.rawFields) args.push("-x");
    return JSON.parse(await this.dissect(pcap, args, options)) as unknown[];
  }

  /** The `-V` packet details, as plain text. */
  text(pcap: Uint8Array, options: AnalyzeOptions = {}): Promise<string> {
    return this.dissect(pcap, ["-V"], options);
  }

  /** Like tshark in a terminal, in a folder that holds only `files`. */
  async run({
    args,
    files = {},
    luaScripts,
  }: RunTsharkRequest["params"]): Promise<RunTsharkResult> {
    const { exitCode, stdout, stderr, module } = await this.opts.tshark.run(
      args,
      { files, luaScripts, workingDirectory: WORKING_DIRECTORY },
    );
    const created = module.FS.readdir(WORKING_DIRECTORY).filter(
      (name) => name !== "." && name !== ".." && !(name in files),
    );
    return {
      exitCode,
      stdout,
      stderr,
      files: Object.fromEntries(
        created.map((name) => [
          name,
          module.FS.readFile(`${WORKING_DIRECTORY}/${name}`),
        ]),
      ),
    };
  }

  private async dissect(
    pcap: Uint8Array,
    outputArgs: readonly string[],
    options: AnalyzeOptions,
  ): Promise<string> {
    const args = ["-r", INPUT, ...outputArgs];
    if (!options.resolveNames) args.push("-n");
    if (options.displayFilter) args.push("-Y", options.displayFilter);
    for (const [name, value] of Object.entries(options.preferences ?? {})) {
      args.push("-o", `${name}:${value}`);
    }
    const result = await this.opts.tshark.run(args, {
      files: { [INPUT]: pcap },
      luaScripts: options.luaScripts,
    });
    assertSuccess("tshark", result);
    return result.stdout;
  }
}

function assertSuccess(program: string, { exitCode, stderr }: RunResult): void {
  if (exitCode === 0) return;
  throw Object.assign(new Error(`${program} exited with code ${exitCode}`), {
    exitCode,
    stderr,
  });
}
