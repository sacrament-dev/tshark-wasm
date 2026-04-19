import type {
  TsharkFactory,
  TsharkFactoryOptions,
  TsharkModule,
} from "./tshark-types";

// tshark.callMain() leaves the module in a post-exit state that's not safe
// to call again — registered dissectors, memory, static state are all soiled.
// So each analyze/run spins up a fresh module. The factory itself is cheap
// to call repeatedly; the heavy lift (wasm compile) is cached by the JS
// engine after the first instantiation.
export interface TsharkSessionOptions {
  factory: TsharkFactory;
  /** Override locateFile to point at the tshark.wasm URL the worker controls. */
  locateFile?: TsharkFactoryOptions["locateFile"];
}

export interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export class TsharkSession {
  constructor(private readonly opts: TsharkSessionOptions) {}

  async wiresharkVersion(): Promise<string> {
    const { stdout } = await this.run(["-v"]);
    const match = stdout.match(/TShark \(Wireshark\)\s+(\S+)/);
    if (!match) {
      throw new Error(`unable to parse Wireshark version from banner:\n${stdout}`);
    }
    return match[1]!;
  }

  /**
   * Mount the given files into MEMFS, run tshark with the given args, capture
   * stdout/stderr, and return the exit code. Creates a fresh module; the
   * caller doesn't need to worry about state bleeding between runs.
   */
  async run(
    args: readonly string[],
    files: Record<string, Uint8Array> = {},
  ): Promise<RunResult> {
    let stdout = "";
    let stderr = "";

    const module: TsharkModule = await this.opts.factory({
      print: (line) => {
        stdout += line + "\n";
      },
      printErr: (line) => {
        stderr += line + "\n";
      },
      locateFile: this.opts.locateFile,
    });

    for (const [path, bytes] of Object.entries(files)) {
      const slash = path.lastIndexOf("/");
      if (slash > 0) {
        const dir = path.slice(0, slash);
        try {
          module.FS.mkdirTree(dir);
        } catch {
          // already exists
        }
      }
      module.FS.writeFile(path, bytes);
    }

    const exitCode = module.callMain([...args]);
    return { exitCode, stdout, stderr };
  }

  /** High-level helper: return parsed -T json output for the given pcap. */
  async analyze(
    pcap: Uint8Array,
    extraArgs: readonly string[] = [],
  ): Promise<{ frames: unknown[]; stderr: string }> {
    const input = "/data/in.pcap";
    const { exitCode, stdout, stderr } = await this.run(
      ["-r", input, "-T", "json", "-n", ...extraArgs],
      { [input]: pcap },
    );
    if (exitCode !== 0) {
      throw Object.assign(new Error(`tshark exited with code ${exitCode}`), {
        exitCode,
        stderr,
      });
    }
    const frames = JSON.parse(stdout) as unknown[];
    return { frames, stderr };
  }
}
