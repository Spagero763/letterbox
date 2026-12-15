export const SECONDS_PER_LEDGER = 5;

export function short(address: string, head = 4, tail = 4): string {
  return address.length <= head + tail + 1 ? address : `${address.slice(0, head)}…${address.slice(-tail)}`;
}

export interface Clock {
  ledger: number;
  at: number;
}

/** When a ledger closed or will close, reckoned from one known ledger at five seconds each. */
export function dateOf(ledger: number, clock: Clock): Date {
  return new Date(clock.at + (ledger - clock.ledger) * SECONDS_PER_LEDGER * 1000);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function day(date: Date): string {
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

export function clockTime(date: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())}`;
}

/** A date, or the time of day when the whole chain lives inside two days. */
export function when(date: Date, fine: boolean): string {
  return fine ? `${clockTime(date)} UTC` : day(date);
}

/** True for a chain short enough that dates alone would all read the same. */
export function isFine(links: { minLedger: number; liveUntil: number }[]): boolean {
  if (links.length === 0) return false;
  const first = Math.min(...links.map((l) => l.minLedger));
  const last = Math.max(...links.map((l) => l.liveUntil));
  return (last - first) * SECONDS_PER_LEDGER < 172_800;
}

/** A span of ledgers in the largest unit that reads naturally. */
export function span(ledgers: number): string {
  const seconds = ledgers * SECONDS_PER_LEDGER;
  if (seconds < 120) return `${Math.round(seconds)} sec`;
  if (seconds < 7200) return `${Math.round(seconds / 60)} min`;
  if (seconds < 172_800) return `${Math.round(seconds / 3600)} hours`;
  return `${Math.round(seconds / 86_400)} days`;
}

export function amount(stroops: bigint, places = 2): string {
  const negative = stroops < 0n;
  const abs = negative ? -stroops : stroops;
  const whole = abs / 10_000_000n;
  const frac = (abs % 10_000_000n).toString().padStart(7, "0").slice(0, places);
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}${places ? `.${frac}` : ""}`;
}

export function grouped(n: number): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export const EXPLORER = "https://stellar.expert/explorer/testnet";
export const explorer = (kind: "tx" | "account" | "contract", id: string) => `${EXPLORER}/${kind}/${id}`;

export function assetLabel(name: string): string {
  return name === "native" ? "XLM" : (name.split(":")[0] ?? name);
}
