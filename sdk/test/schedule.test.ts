import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type ChainParams,
  type LinkPlan,
  MAX_LINKS,
  ScheduleError,
  endLedger,
  finalPeriodStart,
  linkCount,
  longestChain,
  plan,
  sequenceAllows,
  windowOpen,
} from "../src/schedule.ts";

const MAINNET_TTL = 3_110_400;

const params: fc.Arbitrary<ChainParams> = fc
  .record({
    startLedger: fc.integer({ min: 1, max: 80_000_000 }),
    maxEntryTtl: fc.integer({ min: 200, max: 4_000_000 }),
    assets: fc.integer({ min: 1, max: 4 }),
    spares: fc.boolean(),
    fill: fc.double({ min: 0, max: 1, noNaN: true }),
    a: fc.double({ min: 0, max: 1, noNaN: true }),
    b: fc.double({ min: 0, max: 1, noNaN: true }),
    c: fc.double({ min: 0, max: 1, noNaN: true }),
    d: fc.double({ min: 0, max: 1, noNaN: true }),
  })
  .map(({ startLedger, maxEntryTtl, assets, spares, fill, a, b, c, d }) => {
    const perPeriod = assets * (spares ? 2 : 1);
    const periods = 1 + Math.floor(fill * (Math.floor(MAX_LINKS / perPeriod) - 1));
    const between = (lo: number, hi: number, x: number) => lo + Math.floor(x * (hi - lo));
    const term = between(20, maxEntryTtl - 1, a);
    const tail = between(1, Math.floor(term / 8), b);
    const overlap = between(tail + 1, Math.floor(term / 3), c);
    const spareSpan = spares ? between(overlap + 1, term, d) : 0;
    return { startLedger, maxEntryTtl, assets, periods, term, overlap, tail, spareSpan };
  });

/**
 * Plays a chain the way the network would: a link lands only inside its
 * ledger window, only if the account's sequence lets it, and landing moves
 * the sequence past it whether or not the approval took.
 */
function replay(links: LinkPlan[], attempts: { index: number; ledger: number }[]) {
  let position = 0;
  const armed = new Map<number, number>();
  const landed: number[] = [];
  for (const { index, ledger } of [...attempts].sort((x, y) => x.ledger - y.ledger)) {
    const link = links[index]!;
    if (!windowOpen(link, ledger) || !sequenceAllows(link, position)) continue;
    position = index + 1;
    armed.set(link.asset, link.liveUntil);
    landed.push(index);
  }
  return { position, armed, landed };
}

describe("plan", () => {
  it("never asks the network for a longer life than it grants, at any ledger a link can land", () => {
    fc.assert(
      fc.property(params, (p) => {
        for (const link of plan(p)) {
          expect(link.liveUntil - link.minLedger).toBeLessThanOrEqual(p.maxEntryTtl - 1);
          expect(link.liveUntil).toBeGreaterThan(link.maxLedger);
          expect(link.maxLedger).toBeGreaterThanOrEqual(link.minLedger);
        }
      }),
    );
  });

  it("opens each period before the one before it lapses", () => {
    fc.assert(
      fc.property(params, (p) => {
        const links = plan(p);
        for (let period = 1; period < p.periods; period++) {
          const before = links.find((l) => l.period === period - 1)!;
          const next = links.find((l) => l.period === period && !l.spare)!;
          expect(next.minLedger).toBeLessThan(before.liveUntil);
          expect(next.minLedger).toBeLessThan(before.maxLedger);
          expect(next.liveUntil).toBeGreaterThan(before.liveUntil);
        }
      }),
    );
  });

  it("numbers links in the order they can land and never plans more than an account can hold", () => {
    fc.assert(
      fc.property(params, (p) => {
        const links = plan(p);
        expect(links.length).toBe(linkCount(p));
        expect(links.length).toBeLessThanOrEqual(MAX_LINKS);
        links.forEach((link, i) => {
          expect(link.index).toBe(i);
          if (i > 0) expect(link.minLedger).toBeGreaterThanOrEqual(links[i - 1]!.minLedger);
        });
      }),
    );
  });

  it("keeps every asset armed without a gap when each primary lands during the overlap", () => {
    fc.assert(
      fc.property(params, fc.double({ min: 0, max: 1, noNaN: true }), (p, when) => {
        const links = plan(p);
        const primaries = links.filter((l) => !l.spare);
        const attempts = primaries.map((link) => {
          const previous = links.find((l) => l.period === link.period - 1);
          const latest = previous ? previous.liveUntil : link.minLedger;
          return { index: link.index, ledger: link.minLedger + Math.floor(when * (latest - link.minLedger)) };
        });
        const { landed } = replay(links, attempts);
        expect(landed).toEqual(primaries.map((l) => l.index));
        for (const link of primaries) {
          const previous = primaries.find((l) => l.period === link.period - 1 && l.asset === link.asset);
          const at = attempts.find((x) => x.index === link.index)!.ledger;
          if (previous) expect(at).toBeLessThanOrEqual(previous.liveUntil);
        }
      }),
    );
  });

  it("recovers from any set of links that never land, as long as one whole group per period still can", () => {
    fc.assert(
      fc.property(params, fc.array(fc.boolean(), { minLength: MAX_LINKS, maxLength: MAX_LINKS }), (p, lost) => {
        const links = plan(p);
        // A group is lost as a whole: its first link is the only one that can jump the queue.
        const groupLost = (l: LinkPlan) => lost[links.find((g) => g.period === l.period && g.spare === l.spare)!.index]!;
        const attempts = links.filter((l) => !groupLost(l)).map((l) => ({ index: l.index, ledger: l.minLedger }));
        const { armed } = replay(links, attempts);
        for (let asset = 0; asset < p.assets; asset++) {
          const surviving = links.filter((l) => l.asset === asset && !groupLost(l));
          const expected = surviving.length ? Math.max(...surviving.map((l) => l.liveUntil)) : undefined;
          expect(armed.get(asset)).toBe(expected);
        }
      }),
    );
  });

  it("gives an outsider no order of submission that strands an asset the honest order would arm", () => {
    fc.assert(
      fc.property(
        params,
        fc.array(fc.tuple(fc.nat(MAX_LINKS - 1), fc.double({ min: 0, max: 1, noNaN: true })), { maxLength: 40 }),
        (p, noise) => {
          const links = plan(p);
          const hostile = noise
            .filter(([index]) => index < links.length)
            .map(([index, at]) => {
              const link = links[index]!;
              return { index, ledger: link.minLedger + Math.floor(at * (link.maxLedger - link.minLedger)) };
            });
          // The keeper submits every link in order at the last ledger of its window, after any outsider.
          const keeper = links.map((l) => ({ index: l.index, ledger: l.maxLedger }));
          const { armed } = replay(links, [...hostile, ...keeper]);
          const last = endLedger(links);
          for (let asset = 0; asset < p.assets; asset++) expect(armed.get(asset)).toBe(last);
        },
      ),
    );
  });

  it("lets only the first link of a group jump over links that never landed", () => {
    fc.assert(
      fc.property(params, (p) => {
        const links = plan(p);
        for (const link of links) {
          expect(link.skips).toBe(link.asset === 0);
          expect(sequenceAllows(link, link.index)).toBe(true);
          expect(sequenceAllows(link, link.index + 1)).toBe(false);
          if (link.index > 0) expect(sequenceAllows(link, 0)).toBe(link.skips);
        }
      }),
    );
  });

  it("opens a spare after its primary, before the next period, and for the same lapse", () => {
    fc.assert(
      fc.property(params, (p) => {
        fc.pre(p.spareSpan > 0);
        const links = plan(p);
        for (const spare of links.filter((l) => l.spare)) {
          const primary = links.find((l) => l.period === spare.period && l.asset === spare.asset && !l.spare)!;
          expect(spare.minLedger).toBeGreaterThanOrEqual(primary.minLedger);
          expect(spare.liveUntil).toBe(primary.liveUntil);
          expect(spare.maxLedger).toBe(primary.maxLedger);
          const next = links.find((l) => l.period === spare.period + 1);
          if (next) expect(spare.minLedger).toBeLessThan(next.minLedger);
        }
      }),
    );
  });

  it("reports the end of the chain and the start of its final period", () => {
    fc.assert(
      fc.property(params, (p) => {
        const links = plan(p);
        expect(endLedger(links)).toBe(p.startLedger + p.periods * p.term - (p.periods - 1) * p.overlap);
        expect(finalPeriodStart(links)).toBe(endLedger(links) - p.term);
      }),
    );
  });

  it.each([
    ["no assets", { assets: 0 }],
    ["no periods", { periods: 0 }],
    ["more links than signers", { assets: 3, periods: 7 }],
    ["a term the network would refuse", { term: MAINNET_TTL }],
    ["a window that closes at the lapse", { tail: 0 }],
    ["an overlap inside the tail", { overlap: 10, tail: 10 }],
    ["an overlap as long as the term", { overlap: 1000, term: 1000 }],
    ["a spare that opens after the next period", { spareSpan: 50 }],
    ["a spare that opens before its own period", { spareSpan: 1001, term: 1000 }],
    ["a fractional ledger", { startLedger: 1.5 }],
    ["a negative ledger", { startLedger: -1 }],
  ])("refuses %s", (_, change) => {
    const base: ChainParams = {
      startLedger: 1000,
      maxEntryTtl: MAINNET_TTL,
      assets: 2,
      periods: 3,
      term: 100_000,
      overlap: 100,
      tail: 10,
      spareSpan: 0,
    };
    expect(() => plan({ ...base, ...change })).toThrow(ScheduleError);
  });
});

describe("longestChain", () => {
  it("fills the account for two assets with spares on the public network", () => {
    const p = longestChain({ startLedger: 60_000_000, maxEntryTtl: MAINNET_TTL, assets: 2, spares: true });
    const links = plan(p);
    expect(links.length).toBe(20);
    expect(p.periods).toBe(5);
    const days = (endLedger(links) - p.startLedger) / 17_280;
    expect(days).toBeGreaterThan(800);
    expect(days).toBeLessThan(900);
  });

  it("runs longest with one asset and no spares", () => {
    const p = longestChain({ startLedger: 60_000_000, maxEntryTtl: MAINNET_TTL, assets: 1, spares: false });
    expect(plan(p).length).toBe(20);
    expect((endLedger(plan(p)) - p.startLedger) / 17_280 / 365).toBeGreaterThan(9);
  });

  it("refuses more assets than an account has signers for", () => {
    expect(() => longestChain({ startLedger: 1, maxEntryTtl: MAINNET_TTL, assets: 11, spares: true })).toThrow(
      ScheduleError,
    );
  });
});
