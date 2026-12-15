import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { due } from "../src/keeper.ts";
import { type ChainParams, type LinkPlan, MAX_LINKS, endLedger, plan } from "../src/schedule.ts";
import { type LinkView, classify } from "../src/verify.ts";

const START = 1n << 40n;

function views(plans: LinkPlan[], position: number, held: Set<number>, ledger: number): LinkView[] {
  const facts = plans.map((p) => ({
    deposit: "",
    forwarder: "",
    asset: `asset${p.asset}`,
    amount: 1n,
    liveUntil: p.liveUntil,
    sequence: START + BigInt(p.index) + 1n,
    minSequence: p.skips ? START : null,
    minLedger: p.minLedger,
    maxLedger: p.maxLedger,
    inclusionFee: 100,
    costs: { instructions: 0, diskReadBytes: 0, writeBytes: 0, resourceFee: 1n },
  }));
  const states = classify(facts, position, held, ledger);
  return facts.map((f, index) => ({ ...f, index, signer: "", state: states[index]! }));
}

/** A keeper that looks every `every` ledgers, against a network where the links in `burned` fail when they land. */
function run(p: ChainParams, every: number, burned: Set<number>, look: (ledger: number, armed: Map<string, number>, used: number[]) => void) {
  const plans = plan(p);
  const held = new Set(plans.map((l) => l.index));
  const armed = new Map<string, number>();
  const used: number[] = [];
  let position = 0;
  for (let ledger = p.startLedger; ledger <= endLedger(plans); ledger += every) {
    const links = views(plans, position, held, ledger);
    const assets = Array.from({ length: p.assets }, (_, a) => {
      const until = armed.get(`asset${a}`) ?? 0;
      return { contract: `asset${a}`, armedUntil: until >= ledger ? until : null };
    });
    for (const link of due({ links, assets: assets as never, position })) {
      const accepted =
        ledger >= link.minLedger && ledger <= link.maxLedger && (link.minSequence !== null ? position <= link.index : position === link.index);
      expect(accepted, `link ${link.index} at ledger ${ledger}`).toBe(true);
      position = link.index + 1;
      held.delete(link.index);
      used.push(link.index);
      if (!burned.has(link.index)) armed.set(link.asset, link.liveUntil);
    }
    look(ledger, armed, used);
  }
  return { plans, used };
}

const shape = fc
  .record({
    assets: fc.integer({ min: 1, max: 3 }),
    spares: fc.boolean(),
    periods: fc.integer({ min: 1, max: 6 }),
    term: fc.integer({ min: 400, max: 1_500 }),
    every: fc.integer({ min: 3, max: 25 }),
  })
  .filter((s) => s.assets * s.periods * (s.spares ? 2 : 1) <= MAX_LINKS)
  .map((s) => ({
    every: s.every,
    params: {
      startLedger: 10_000,
      maxEntryTtl: 6_000,
      assets: s.assets,
      periods: s.periods,
      term: s.term,
      overlap: 60,
      tail: 30,
      spareSpan: s.spares ? Math.floor(s.term / 3) : 0,
    } satisfies ChainParams,
  }));

describe("the keeper", () => {
  it("never submits a link the network would refuse, and keeps every asset armed to the end", () => {
    fc.assert(
      fc.property(shape, ({ params, every }) => {
        const { plans, used } = run(params, every, new Set(), (ledger, armed) => {
          for (let a = 0; a < params.assets; a++) expect(armed.get(`asset${a}`)).toBeGreaterThanOrEqual(ledger);
        });
        expect(used).toEqual(plans.filter((l) => !l.spare).map((l) => l.index));
      }),
      { numRuns: 60 },
    );
  }, 120_000);

  it("uses a spare only for an asset whose primary failed, and has it armed again soon after the spare opens", () => {
    fc.assert(
      fc.property(shape, fc.array(fc.nat(MAX_LINKS - 1), { maxLength: 6 }), ({ params, every }, picks) => {
        fc.pre(params.spareSpan > 0);
        const plans = plan(params);
        const burned = new Set(picks.filter((i) => i < plans.length && !plans[i]!.spare));
        const { used } = run(params, every, burned, (ledger, armed) => {
          for (const link of plans.filter((l) => l.spare)) {
            if (ledger >= link.minLedger + every && ledger <= link.maxLedger) {
              expect(armed.get(`asset${link.asset}`)).toBeGreaterThanOrEqual(link.liveUntil);
            }
          }
        });
        for (const link of plans.filter((l) => l.spare && used.includes(l.index))) {
          const group = plans.filter((l) => l.spare && l.period === link.period);
          expect(group.some((l) => burned.has(l.index - group.length))).toBe(true);
        }
      }),
      { numRuns: 60 },
    );
  }, 120_000);

  it("does nothing when every open link would only repeat an approval that is already live", () => {
    const p: ChainParams = { startLedger: 100, maxEntryTtl: 6_000, assets: 2, periods: 2, term: 900, overlap: 60, tail: 30, spareSpan: 300 };
    const plans = plan(p);
    const lapse = plans[0]!.liveUntil;
    const links = views(plans, 2, new Set([2, 3, 4, 5, 6, 7]), lapse - 200);
    expect(links.slice(2, 4).map((l) => l.state)).toEqual(["open", "open"]);
    const assets = [0, 1].map((a) => ({ contract: `asset${a}`, armedUntil: lapse }));
    expect(due({ links, assets: assets as never, position: 2 })).toEqual([]);
  });

  it("submits the spare ahead of the one it needs, because only the first of a group may skip", () => {
    const p: ChainParams = { startLedger: 100, maxEntryTtl: 6_000, assets: 2, periods: 2, term: 900, overlap: 60, tail: 30, spareSpan: 300 };
    const plans = plan(p);
    const lapse = plans[0]!.liveUntil;
    const links = views(plans, 2, new Set([2, 3, 4, 5, 6, 7]), lapse - 200);
    const assets = [
      { contract: "asset0", armedUntil: lapse },
      { contract: "asset1", armedUntil: null },
    ];
    expect(due({ links, assets: assets as never, position: 2 }).map((l) => l.index)).toEqual([2, 3]);
  });
});

describe("classify", () => {
  const p: ChainParams = { startLedger: 100, maxEntryTtl: 6_000, assets: 2, periods: 2, term: 900, overlap: 60, tail: 30, spareSpan: 300 };
  const plans = plan(p);
  const all = new Set(plans.map((l) => l.index));

  it("starts with the first group open and everything else waiting", () => {
    expect(views(plans, 0, all, 100).map((l) => l.state)).toEqual(["open", "open", "waiting", "waiting", "waiting", "waiting", "waiting", "waiting"]);
  });

  it("tells a link that landed from one a later link jumped over", () => {
    const held = new Set([1, 3, 4, 5, 6, 7]);
    expect(views(plans, 3, held, 800).map((l) => l.state).slice(0, 4)).toEqual(["used", "passed", "used", "open"]);
  });

  it("counts a link behind a dead one as missed, until the next group can skip past both", () => {
    const afterFirstWindow = plans[0]!.maxLedger + 1;
    const states = views(plans, 0, all, afterFirstWindow).map((l) => l.state);
    expect(states.slice(0, 4)).toEqual(["missed", "missed", "missed", "missed"]);
    expect(states.slice(4)).toEqual(["open", "open", "waiting", "waiting"]);
  });
});
