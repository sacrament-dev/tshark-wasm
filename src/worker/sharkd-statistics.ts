// Translates what sharkd says about a whole capture into the types in
// rpc_schema.ts.

import type {
  CapturedObject,
  Conversation,
  ConversationProtocol,
  ExpertEntry,
  FollowStreamResult,
  ProtocolStatistics,
  Statistics,
  StreamEndpoint,
} from "../rpc_schema";
import { base64ToBytes } from "./base64";

const CONVERSATIONS: Record<ConversationProtocol, string> = {
  ethernet: "conv:Ethernet",
  ipv4: "conv:IPv4",
  ipv6: "conv:IPv6",
  tcp: "conv:TCP",
  udp: "conv:UDP",
};
const PROTOCOLS = "phs";
const EXPERT = "expert";
const OBJECTS = ["eo:http", "eo:smb", "eo:tftp", "eo:imf", "eo:dicom"];

/** The parameters of a `tap` request that `toStatistics` can read. */
export const STATISTICS_TAPS = Object.fromEntries(
  [...Object.values(CONVERSATIONS), PROTOCOLS, EXPERT, ...OBJECTS].map(
    (tap, i) => [`tap${i}`, tap],
  ),
);

export interface SharkdTaps {
  taps: SharkdTap[];
}

interface SharkdTap {
  tap: string;
  convs?: SharkdConversation[];
  protos?: SharkdProtocol[];
  details?: { f: number; s: string; g: string; m: string; p: string }[];
  objects?: SharkdObject[];
}

interface SharkdConversation {
  saddr: string;
  daddr: string;
  sport?: string;
  dport?: string;
  txf: number;
  txb: number;
  rxf: number;
  rxb: number;
  start: number;
  stop: number;
  filter: string;
}

interface SharkdProtocol {
  proto: string;
  frames: number;
  bytes: number;
  protos?: SharkdProtocol[];
}

interface SharkdObject {
  pkt: number;
  hostname?: string;
  type?: string;
  filename?: string;
  _download: string;
  len: number;
}

export function toStatistics({ taps }: SharkdTaps): Statistics {
  // sharkd answers in an order of its own.
  const find = (name: string) => taps.find(({ tap }) => tap === name);
  return {
    conversations: Object.fromEntries(
      Object.entries(CONVERSATIONS).map(([protocol, tap]) => [
        protocol,
        (find(tap)?.convs ?? []).map(toConversation),
      ]),
    ) as Statistics["conversations"],
    protocols: (find(PROTOCOLS)?.protos ?? []).map(toProtocolStatistics),
    expert: (find(EXPERT)?.details ?? [])
      .map(
        ({ f, s, g, p, m }): ExpertEntry => ({
          frame: f,
          severity: s,
          group: g,
          protocol: p,
          message: m,
        }),
      )
      .reverse(),
    objects: OBJECTS.flatMap((tap) => find(tap)?.objects ?? []).map(toObject),
  };
}

function toConversation(conversation: SharkdConversation): Conversation {
  const { saddr, daddr, sport, dport, start, stop } = conversation;
  return {
    a: toEndpoint(saddr, sport),
    b: toEndpoint(daddr, dport),
    aToB: { frames: conversation.txf, bytes: conversation.txb },
    bToA: { frames: conversation.rxf, bytes: conversation.rxb },
    start,
    duration: stop - start,
    displayFilter: conversation.filter,
  };
}

function toProtocolStatistics(protocol: SharkdProtocol): ProtocolStatistics {
  const { proto, frames, bytes, protos } = protocol;
  return {
    name: proto,
    frames,
    bytes,
    ...(protos && { children: protos.map(toProtocolStatistics) }),
  };
}

function toObject(object: SharkdObject): CapturedObject {
  return {
    id: object._download,
    frame: object.pkt,
    host: object.hostname ?? "",
    type: object.type ?? "",
    name: object.filename ?? "",
    size: object.len,
  };
}

/** sharkd's `follow` result. */
export interface SharkdStream {
  chost: string;
  cport: string;
  shost: string;
  sport: string;
  payloads?: { n: number; d: string; s?: 1 }[];
}

export function toStream(stream: SharkdStream): FollowStreamResult {
  return {
    client: toEndpoint(stream.chost, stream.cport),
    server: toEndpoint(stream.shost, stream.sport),
    chunks: (stream.payloads ?? []).map(({ n, d, s }) => ({
      frame: n,
      sender: s ? "server" : "client",
      data: base64ToBytes(d),
    })),
  };
}

function toEndpoint(address: string, port?: string): StreamEndpoint {
  return { address, ...(port !== undefined && { port: Number(port) }) };
}
