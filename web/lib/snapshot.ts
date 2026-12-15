import type { Report } from "@letterbox/sdk";

/** A verify report with its big integers as text, so it can cross from server to browser. */
export type Snapshot = string;

export function pack(report: Report): Snapshot {
  return JSON.stringify(report, (_, v) => (typeof v === "bigint" ? `${v}n` : v));
}

export function unpack(snapshot: Snapshot): Report {
  return JSON.parse(snapshot, (_, v) => (typeof v === "string" && /^-?\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v));
}
