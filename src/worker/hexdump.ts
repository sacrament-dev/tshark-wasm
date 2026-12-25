/**
 * Lay out whitespace-separated hex bytes as the offset-prefixed dump that
 * text2pcap reads, 16 bytes to a line. Same output as ConvertHexToBytes in
 * the Go server's pkg/hex.
 */
export function toHexdump(hex: string): string {
  const words = hex.split(/\s+/).filter((w) => w !== "");
  let dump = "";
  for (let i = 0; i < words.length; i += 16) {
    const offset = i.toString(16).padStart(4, "0");
    dump += `${offset} ${words.slice(i, i + 16).join(" ")}\n`;
  }
  return dump;
}
