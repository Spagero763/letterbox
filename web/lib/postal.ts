/** Deterministic print furniture drawn from chain data, so no two addresses look alike. */

function bytesOf(text: string): number[] {
  if (/^([0-9a-f]{2})+$/i.test(text)) return (text.match(/../g) ?? []).map((pair) => parseInt(pair, 16));
  // Not hex: mix the characters so nearby strings still give unrelated bytes.
  const out: number[] = [];
  let h = 2166136261;
  for (let i = 0; i < Math.max(8, text.length); i++) {
    h ^= text.charCodeAt(i % Math.max(1, text.length)) + i;
    h = Math.imul(h, 16777619);
    out.push((h >>> 13) & 255);
  }
  return out;
}

export interface Rosette {
  /** One closed curve in a 100 by 100 box centred on 50,50. */
  path: string;
  /** Copies of the curve, each scaled and turned, that build the engraving. */
  rings: { scale: number; turn: number }[];
}

/**
 * A guilloche rosette, the lathe pattern printed on stamps and banknotes.
 * Petal count, depth and twist all come from the hash, so a stamp's engraving
 * is a picture of the transaction it stands for.
 */
export function rosette(hashHex: string): Rosette {
  const b = bytesOf(hashHex);
  const at = (i: number) => b[i % b.length]!;
  const petals = 11 + (at(0) % 14);
  const depth = 0.07 + (at(1) % 50) / 500;
  const inner = 2 + (at(2) % 3);
  const wobble = 0.012 + (at(3) % 30) / 1500;
  const points: string[] = [];
  const steps = 240;
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const r = 46 * (1 - depth + depth * Math.cos(petals * t)) * (1 + wobble * Math.sin(inner * petals * t));
    const x = 50 + r * Math.cos(t);
    const y = 50 + r * Math.sin(t);
    points.push(`${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  const count = 11 + (at(4) % 4);
  const twist = (360 / petals / 2) * (0.35 + (at(5) % 50) / 100);
  const rings = Array.from({ length: count }, (_, i) => ({ scale: 1 - i * (0.7 / count), turn: i * twist }));
  return { path: `${points.join("")}Z`, rings };
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/**
 * A Stellar address as four-state bars: each character gives two bars, each
 * bar one of tracker, ascender, descender or full.
 */
export function barcode(address: string): number[] {
  const bars: number[] = [];
  for (const ch of address) {
    const v = Math.max(0, BASE32.indexOf(ch));
    bars.push(v & 3, (v >> 2) & 3);
  }
  return bars;
}
