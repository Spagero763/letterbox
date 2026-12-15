/** A classic account holds at most this many signers, and every link is one signer. */
export const MAX_LINKS = 20;

export interface ChainParams {
  /** Ledger the chain is built at. The first approval can land from here on. */
  startLedger: number;
  /** Network setting: the longest an allowance may live, in ledgers. */
  maxEntryTtl: number;
  /** How many assets get armed. Each needs its own link in every period. */
  assets: number;
  periods: number;
  /** Ledgers each approval is asked to live for, counted from the ledger its window opens. */
  term: number;
  /** The next window opens this many ledgers before the current approval lapses. */
  overlap: number;
  /** A window closes this many ledgers before its own approval would lapse. */
  tail: number;
  /**
   * Zero for no spares. Otherwise every period gets a second link per asset
   * that only opens this many ledgers before the lapse. A link that fails
   * still burns its signer, so the spare is the second try. It opens late so
   * one bad moment cannot burn both, and by then it asks for a short life,
   * which still lands if the network has cut `maxEntryTtl` since.
   */
  spareSpan: number;
}

export interface LinkPlan {
  /** Position in the chain. The link's sequence number is the chain start plus `index + 1`. */
  index: number;
  period: number;
  /** Index into the asset list. */
  asset: number;
  spare: boolean;
  /**
   * Whether the link may jump over earlier links that never landed. Only the
   * first link of a group may, so nobody can submit a later asset's link to
   * knock out an earlier one from the same group.
   */
  skips: boolean;
  minLedger: number;
  maxLedger: number;
  /** Ledger the approval lapses at. */
  liveUntil: number;
}

export class ScheduleError extends Error {}

function check(ok: boolean, message: string): asserts ok {
  if (!ok) throw new ScheduleError(message);
}

export function linkCount(p: Pick<ChainParams, "assets" | "periods" | "spareSpan">): number {
  return p.assets * p.periods * (p.spareSpan > 0 ? 2 : 1);
}

export function plan(p: ChainParams): LinkPlan[] {
  for (const [name, value] of Object.entries(p)) {
    check(Number.isSafeInteger(value) && value >= 0, `${name} must be a whole number`);
  }
  check(p.assets >= 1 && p.periods >= 1, "need at least one asset and one period");
  check(linkCount(p) <= MAX_LINKS, `a chain holds at most ${MAX_LINKS} links`);
  check(p.term >= 1 && p.term <= p.maxEntryTtl - 1, "term must fit inside maxEntryTtl");
  check(p.tail >= 1, "the window must close before the approval lapses");
  check(p.overlap > p.tail && p.overlap < p.term, "overlap must sit between tail and term");
  if (p.spareSpan > 0) {
    check(p.spareSpan > p.overlap, "a spare must open before the next period does");
    check(p.spareSpan <= p.term, "a spare cannot open before its own period");
  }

  const links: LinkPlan[] = [];
  let open = p.startLedger;
  for (let period = 0; period < p.periods; period++) {
    const liveUntil = open + p.term;
    const maxLedger = liveUntil - p.tail;
    const groups = [{ spare: false, minLedger: open }];
    if (p.spareSpan > 0) groups.push({ spare: true, minLedger: liveUntil - p.spareSpan });
    for (const group of groups) {
      for (let asset = 0; asset < p.assets; asset++) {
        links.push({
          index: links.length,
          period,
          asset,
          spare: group.spare,
          skips: asset === 0,
          minLedger: group.minLedger,
          maxLedger,
          liveUntil,
        });
      }
    }
    open = liveUntil - p.overlap;
  }
  return links;
}

/** The ledger the last approval lapses at. Anything paid in after it is stranded. */
export function endLedger(links: LinkPlan[]): number {
  return Math.max(...links.map((l) => l.liveUntil));
}

/** First ledger of the final period. From here on the address should not be handed out. */
export function finalPeriodStart(links: LinkPlan[]): number {
  const last = Math.max(...links.map((l) => l.period));
  return Math.min(...links.filter((l) => l.period === last).map((l) => l.minLedger));
}

/**
 * Whether a link can still be included, given how many sequence numbers past
 * the chain start the account is (the index of the last landed link plus one).
 */
export function sequenceAllows(link: LinkPlan, position: number): boolean {
  return link.skips ? position <= link.index : position === link.index;
}

export function windowOpen(link: LinkPlan, ledger: number): boolean {
  return ledger >= link.minLedger && ledger <= link.maxLedger;
}

/** Ledgers per day at the five second close time. Used only to describe a chain, never to build one. */
export const LEDGERS_PER_DAY = 17_280;

/** The longest chain the network allows for a given number of assets. */
export function longestChain(input: {
  startLedger: number;
  maxEntryTtl: number;
  assets: number;
  spares: boolean;
}): ChainParams {
  const perPeriod = input.assets * (input.spares ? 2 : 1);
  const periods = Math.floor(MAX_LINKS / perPeriod);
  check(periods >= 1, "too many assets for one account");
  return {
    startLedger: input.startLedger,
    maxEntryTtl: input.maxEntryTtl,
    assets: input.assets,
    periods,
    term: input.maxEntryTtl - 1 - LEDGERS_PER_DAY,
    overlap: 14 * LEDGERS_PER_DAY,
    tail: LEDGERS_PER_DAY,
    spareSpan: input.spares ? Math.floor(input.maxEntryTtl / 3) : 0,
  };
}
