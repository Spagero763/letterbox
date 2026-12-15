import type { LinkView, Report } from "@letterbox/sdk";

export type PeriodState = "used" | "open" | "waiting" | "lost";

export interface Period {
  number: number;
  /** First ledger any of its links can land. */
  opens: number;
  /** Ledger its approvals lapse at. */
  lapses: number;
  primaries: LinkView[];
  spares: LinkView[];
  state: PeriodState;
}

/** Groups links into renewal periods: every link that approves until the same ledger. */
export function periodsOf(report: Pick<Report, "links">): Period[] {
  const byLapse = new Map<number, LinkView[]>();
  for (const link of report.links) byLapse.set(link.liveUntil, [...(byLapse.get(link.liveUntil) ?? []), link]);
  return [...byLapse.entries()]
    .sort(([a], [b]) => a - b)
    .map(([lapses, links], i) => {
      const secondGroup = links.findIndex((l, at) => at > 0 && l.minSequence !== null);
      const primaries = secondGroup < 0 ? links : links.slice(0, secondGroup);
      const spares = secondGroup < 0 ? [] : links.slice(secondGroup);
      let state: PeriodState = "lost";
      if (links.some((l) => l.state === "used")) state = "used";
      else if (links.some((l) => l.state === "open")) state = "open";
      else if (links.some((l) => l.state === "waiting")) state = "waiting";
      return { number: i + 1, opens: Math.min(...links.map((l) => l.minLedger)), lapses, primaries, spares, state };
    });
}
