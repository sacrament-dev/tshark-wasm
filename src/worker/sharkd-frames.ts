// Translates sharkd's terse JSON into the types in rpc_schema.ts.

import type {
  ByteSource,
  FrameDetail,
  FrameSummary,
  ProtocolNode,
} from "../rpc_schema";
import { base64ToBytes } from "./base64";

/** What's needed from sharkd's `status` result. */
export interface SharkdStatus {
  frames: number;
  column_info: { format: string }[];
}

/** An entry of sharkd's `frames` result. */
export interface SharkdFrameRow {
  num: number;
  c: string[];
  bg?: string;
  fg?: string;
}

/** sharkd's `frame` result. */
export interface SharkdFrame {
  name?: string;
  bytes?: string;
  ds?: { name: string; bytes: string }[];
  tree?: SharkdNode[];
  followers?: { protocol: string; filter: string; sub_stream?: number }[];
}

interface SharkdNode {
  l: string;
  fn?: string;
  f?: string;
  t?: string;
  h?: [offset: number, length: number];
  ds?: number;
  g?: boolean;
  s?: string;
  n?: SharkdNode[];
}

// Wireshark's column formats. The default columns differ between versions.
const COLUMNS = {
  time: "%t",
  source: "%s",
  destination: "%d",
  protocol: "%p",
  length: "%L",
  info: "%i",
};

/** Returns a converter for the rows of a capture with these columns. */
export function frameSummarizer(
  columns: SharkdStatus["column_info"],
): (row: SharkdFrameRow) => FrameSummary {
  const formats = columns.map(({ format }) => format);
  const positions = Object.entries(COLUMNS).map(
    ([name, format]) => [name, formats.indexOf(format)] as const,
  );
  return (row) =>
    toFrameSummary(
      row,
      Object.fromEntries(
        positions.map(([name, position]) => [name, row.c[position] ?? ""]),
      ) as Record<keyof typeof COLUMNS, string>,
    );
}

function toFrameSummary(
  row: SharkdFrameRow,
  columns: Record<keyof typeof COLUMNS, string>,
): FrameSummary {
  return {
    index: row.num,
    ...columns,
    length: Number(columns.length),
    ...(row.bg && { background: row.bg }),
    ...(row.fg && { foreground: row.fg }),
  };
}

export function toFrameDetail(index: number, frame: SharkdFrame): FrameDetail {
  const sources: ByteSource[] = [
    { name: frame.name ?? "Frame", hex: base64ToHex(frame.bytes ?? "") },
    ...(frame.ds ?? []).map(({ name, bytes }) => ({
      name,
      hex: base64ToHex(bytes),
    })),
  ];
  return {
    index,
    sources,
    tree: (frame.tree ?? []).map(toProtocolNode),
    streams: (frame.followers ?? []).map(({ protocol, filter, sub_stream }) => ({
      protocol,
      displayFilter: filter,
      ...(sub_stream !== undefined && { subStream: sub_stream }),
    })),
  };
}

function toProtocolNode(node: SharkdNode): ProtocolNode {
  const name = node.fn ?? "";
  const value = filterValue(name, node.f);
  return {
    name,
    label: node.g ? `[${node.l}]` : node.l,
    ...(value !== undefined && { value }),
    ...(node.t === "proto" && { protocol: true }),
    ...(node.g && { generated: true }),
    ...(node.s && { severity: node.s }),
    ...(node.h && {
      bytes: { source: node.ds ?? 0, offset: node.h[0], length: node.h[1] },
    }),
    ...(node.n && { children: node.n.map(toProtocolNode) }),
  };
}

/** The value in a filter such as `ip.src == 192.0.2.1`. */
function filterValue(name: string, filter?: string): string | undefined {
  const prefix = `${name} == `;
  if (!name || !filter?.startsWith(prefix)) return undefined;
  const value = filter.slice(prefix.length);
  return value.startsWith('"') ? unquote(value) : value;
}

function unquote(value: string): string {
  return value.slice(1, -1).replace(/\\(["\\])/g, "$1");
}

function base64ToHex(base64: string): string {
  return Array.from(base64ToBytes(base64), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
