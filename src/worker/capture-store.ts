import type {
  CompleteFieldRequest,
  CompleteFieldResult,
  FollowStreamRequest,
  FollowStreamResult,
  FrameDetail,
  GetFrameRequest,
  GetStatisticsRequest,
  ListFramesRequest,
  ListFramesResult,
  OpenSessionRequest,
  OpenSessionResult,
  ReadObjectRequest,
  ReadObjectResult,
  SessionHandle,
  Statistics,
} from "../rpc_schema";
import { base64ToBytes } from "./base64";
import type { WasmProgram } from "./program";
import { Sharkd, SharkdError } from "./sharkd";
import {
  type SharkdFrame,
  type SharkdFrameRow,
  type SharkdStatus,
  frameSummarizer,
  toFrameDetail,
} from "./sharkd-frames";
import {
  type SharkdStream,
  type SharkdTaps,
  STATISTICS_TAPS,
  toStatistics,
  toStream,
} from "./sharkd-statistics";

export class UnknownSessionError extends Error {}

/** Holds the capture that is open, and the sharkd that has read it. */
export class CaptureStore {
  private sharkd?: { instance: Sharkd; setup: string; messages: string[] };
  private session?: SessionHandle;
  private toSummary = frameSummarizer([]);
  private opened = 0;

  constructor(private readonly program: WasmProgram) {}

  async open(params: OpenSessionRequest["params"]): Promise<OpenSessionResult> {
    this.session = undefined;
    const { instance: sharkd, messages } = await this.sharkdWith(params);
    sharkd.load(params.pcap);
    const { frames, column_info } = sharkd.request<SharkdStatus>("status");
    this.toSummary = frameSummarizer(column_info);
    this.session = `capture-${++this.opened}`;
    return {
      session: this.session,
      frames,
      luaMessages: params.luaScripts
        ? [...messages, ...sharkd.takeMessages()]
        : [],
    };
  }

  listFrames(params: ListFramesRequest["params"]): ListFramesResult {
    const sharkd = this.sharkdFor(params.session);
    const filter = checkFilter(sharkd, params.displayFilter);
    const rows = sharkd.request<SharkdFrameRow[]>("frames", {
      filter,
      // sharkd reads 0 as "no value given", and rejects it.
      skip: params.skip || undefined,
      limit: params.limit || undefined,
    });
    const { frames: total } = sharkd.request<{ frames: number }>("intervals", {
      filter,
    });
    return { frames: rows.map(this.toSummary), total };
  }

  getFrame({ session, index }: GetFrameRequest["params"]): FrameDetail {
    const frame = this.sharkdFor(session).request<SharkdFrame>("frame", {
      frame: index,
      proto: true,
      bytes: true,
    });
    return toFrameDetail(index, frame);
  }

  getStatistics(params: GetStatisticsRequest["params"]): Statistics {
    const sharkd = this.sharkdFor(params.session);
    const filter = checkFilter(sharkd, params.displayFilter);
    return toStatistics(
      sharkd.request<SharkdTaps>("tap", { ...STATISTICS_TAPS, filter }),
    );
  }

  followStream(params: FollowStreamRequest["params"]): FollowStreamResult {
    const { protocol, displayFilter, subStream } = params.stream;
    const stream = this.sharkdFor(params.session).request<SharkdStream>(
      "follow",
      { follow: protocol, filter: displayFilter, sub_stream: subStream },
    );
    return toStream(stream);
  }

  readObject(params: ReadObjectRequest["params"]): ReadObjectResult {
    const { data } = this.sharkdFor(params.session).request<{ data?: string }>(
      "download",
      { token: params.object },
    );
    if (data === undefined) {
      throw new SharkdError(`no object '${params.object}'`);
    }
    return { data: base64ToBytes(data) };
  }

  completeField(params: CompleteFieldRequest["params"]): CompleteFieldResult {
    const { field = [] } = this.sharkdFor(params.session).request<{
      field?: { f: string; n: string }[];
    }>("complete", { field: params.prefix });
    return { fields: field.map(({ f, n }) => ({ name: f, description: n })) };
  }

  close(session: SessionHandle): void {
    this.sharkdFor(session);
    this.session = undefined;
    // The next capture gets a new instance, so this one's memory is freed.
    this.sharkd = undefined;
  }

  private sharkdFor(session: SessionHandle): Sharkd {
    if (!this.sharkd || session !== this.session) {
      throw new UnknownSessionError(`no open capture '${session}'`);
    }
    return this.sharkd.instance;
  }

  /** Preferences and scripts stay in sharkd, so other ones need a new one. */
  private async sharkdWith({
    preferences,
    luaScripts,
  }: Omit<OpenSessionRequest["params"], "pcap">) {
    const setup = JSON.stringify([preferences, luaScripts]);
    if (this.sharkd?.setup !== setup || this.sharkd.instance.hasStopped) {
      const instance = await Sharkd.start(
        this.program,
        preferences,
        luaScripts,
      );
      this.sharkd = { instance, setup, messages: instance.takeMessages() };
    }
    return this.sharkd;
  }
}

/** Fails with what is wrong with a filter. The other requests don't say it. */
function checkFilter(sharkd: Sharkd, filter?: string): string | undefined {
  if (!filter) return undefined;
  sharkd.request("check", { filter });
  return filter;
}
