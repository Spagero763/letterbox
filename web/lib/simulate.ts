import type { LinkState, LinkView, Report } from "@letterbox/sdk";

type Sdk = typeof import("@letterbox/sdk");

/** Where the chain really stands, read from a verify report. A run starts from here. */
export interface Origin {
  ledger: number;
  position: number;
  /** Links whose signer is still installed on the account. */
  held: ReadonlySet<number>;
  /** Per asset, the ledger its live approval runs to. */
  armed: ReadonlyMap<string, number>;
}

export function originOf(report: Report, ledger: number): Origin {
  return {
    ledger,
    position: report.position,
    held: new Set(report.links.filter((l) => l.state !== "used").map((l) => l.index)),
    armed: new Map(report.assets.flatMap((a) => (a.armedUntil ? [[a.contract, a.armedUntil] as const] : []))),
  };
}

export interface SimLanding {
  index: number;
  ledger: number;
  /** False for a torn-off stamp: it lands, spends its signer and approves nothing. */
  ok: boolean;
}

/**
 * Plays the rest of a chain forward with the library's own keeper logic: one
 * pass in the very next ledger, then one every `step` ledgers. Links in `torn`
 * fail when they land.
 */
export function simulate(sdk: Sdk, links: LinkView[], torn: ReadonlySet<number>, step: number, origin: Origin): SimLanding[] {
  const end = Math.max(...links.map((l) => l.liveUntil));
  const assets = [...new Set(links.map((l) => l.asset))];
  const held = new Set(origin.held);
  const armed = new Map(origin.armed);
  const landings: SimLanding[] = [];
  let position = origin.position;
  for (let ledger = origin.ledger + 1; ledger <= end; ledger += step) {
    const states = sdk.classify(links, position, held, ledger);
    const views = links.map((l, i) => ({ ...l, state: states[i]! }));
    const picked = sdk.due({
      links: views,
      position,
      assets: assets.map((contract) => {
        const until = armed.get(contract) ?? 0;
        return { contract, name: "", waiting: 0n, armedUntil: until >= ledger ? until : null, coveredUntil: null, trustline: "open" as const };
      }),
    });
    for (const link of picked) {
      position = link.index + 1;
      held.delete(link.index);
      const ok = !torn.has(link.index);
      landings.push({ index: link.index, ledger, ok });
      if (ok) armed.set(link.asset, Math.max(armed.get(link.asset) ?? 0, link.liveUntil));
    }
  }
  return landings;
}

export interface Moment {
  states: LinkState[];
  /** Per asset: the ledger its live approval runs to, or null. */
  armed: Map<string, number | null>;
  /** Per asset: the next approval to land after this ledger, or null if none ever does. */
  next: Map<string, SimLanding | null>;
}

/** The state of the chain at one ledger of a run. */
export function momentAt(sdk: Sdk, links: LinkView[], landings: SimLanding[], ledger: number, origin: Origin): Moment {
  const past = landings.filter((l) => l.ledger <= ledger);
  const held = new Set(origin.held);
  for (const l of past) held.delete(l.index);
  const position = Math.max(origin.position, ...past.map((l) => l.index + 1));
  const states = sdk.classify(links, position, held, ledger);
  const armed = new Map<string, number | null>();
  const next = new Map<string, SimLanding | null>();
  for (const asset of new Set(links.map((l) => l.asset))) {
    const until = Math.max(
      origin.armed.get(asset) ?? 0,
      ...past.filter((l) => l.ok && links[l.index]!.asset === asset).map((l) => links[l.index]!.liveUntil),
    );
    armed.set(asset, until >= ledger ? until : null);
    const coming = landings.find((l) => l.ledger > ledger && l.ok && links[l.index]!.asset === asset);
    next.set(asset, coming ?? null);
  }
  return { states, armed, next };
}

/** For one asset, the stretches of ledgers during which a sweep works. */
export function coverage(links: LinkView[], landings: SimLanding[], asset: string, origin: Origin): [number, number][] {
  const spans = landings
    .filter((l) => l.ok && links[l.index]!.asset === asset)
    .map((l) => [l.ledger, links[l.index]!.liveUntil] as [number, number]);
  const standing = origin.armed.get(asset) ?? 0;
  if (standing >= origin.ledger) spans.push([origin.ledger, standing]);
  spans.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else merged.push([...span]);
  }
  return merged;
}
