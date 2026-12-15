import {
  Address,
  Contract,
  Keypair,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { buildLink, instanceKey } from "./links.ts";
import type { Network } from "./network.ts";
import { ChainError, invoke, sponsored, submit } from "./rpc.ts";
import { LEDGERS_PER_DAY } from "./schedule.ts";
import { type LinkView, type Report, type VerifyInput, verify } from "./verify.ts";

export type Action =
  | { kind: "link"; index: number; ok: boolean; hash: string; ledger: number }
  | { kind: "sweep"; asset: string; amount: bigint; ok: boolean; hash?: string; ledger?: number; reason?: string }
  | { kind: "extend"; ok: boolean; hash?: string; reason?: string };

/**
 * Picks the links worth submitting now. A link is worth it when its window is
 * open and it would push an asset's approval further out. Links ahead of it in
 * the same group go first, because only a group's first link may skip.
 */
export function due(report: Pick<Report, "links" | "assets" | "position">): LinkView[] {
  const armed = new Map(report.assets.map((a) => [a.contract, a.armedUntil ?? 0]));
  const picked: LinkView[] = [];
  let group: LinkView[] = [];
  const flush = () => {
    let last = -1;
    const reach = new Map(armed);
    group.forEach((link, i) => {
      if (link.state === "open" && link.liveUntil > (reach.get(link.asset) ?? 0)) {
        reach.set(link.asset, link.liveUntil);
        last = i;
      }
    });
    if (last < 0) return;
    const run = group.slice(0, last + 1).filter((l) => l.index >= report.position);
    if (run.some((l) => l.state !== "open")) return;
    for (const link of run) {
      picked.push(link);
      armed.set(link.asset, Math.max(armed.get(link.asset) ?? 0, link.liveUntil));
    }
  };
  for (const link of report.links) {
    if (link.minSequence !== null) {
      flush();
      group = [];
    }
    group.push(link);
  }
  flush();
  return picked;
}

function forwarderKeys(forwarder: string, links: number): xdr.LedgerKey[] {
  const address = new Address(forwarder).toScAddress();
  const linkKeys = Array.from({ length: links }, (_, i) =>
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: address,
        key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Link"), xdr.ScVal.scvU32(i)]),
        durability: xdr.ContractDataDurability.persistent,
      }),
    ),
  );
  return [instanceKey(forwarder), ...linkKeys];
}

/** Pushes out the life of the forwarder and its stored links when any of them has under a month left. */
async function extend(server: rpc.Server, network: Network, payer: Keypair, report: Report): Promise<Action | null> {
  const keys = forwarderKeys(report.forwarder!, report.links.length);
  const found = await server.getLedgerEntries(...keys);
  const soonest = Math.min(...found.entries.map((e) => e.liveUntilLedgerSeq ?? Number.MAX_SAFE_INTEGER));
  if (soonest - found.latestLedger > 30 * LEDGERS_PER_DAY) return null;
  try {
    const op = Operation.extendFootprintTtl({ extendTo: 120 * LEDGERS_PER_DAY });
    const data = new SorobanDataBuilder().setFootprint(keys, []).build();
    const source = await server.getAccount(payer.publicKey());
    const draft = new TransactionBuilder(source, { fee: "1000", networkPassphrase: network.passphrase, sorobanData: data })
      .addOperation(op)
      .setTimeout(120)
      .build();
    const sim = await server.simulateTransaction(draft);
    if (rpc.Api.isSimulationError(sim)) return { kind: "extend", ok: false, reason: sim.error };
    const tx = rpc.assembleTransaction(draft, sim).build();
    tx.sign(payer);
    const landed = await submit(server, tx);
    return { kind: "extend", ok: landed.ok, hash: landed.hash };
  } catch (e) {
    return { kind: "extend", ok: false, reason: (e as Error).message };
  }
}

export function sweepCall(forwarder: string, asset: string, amount: bigint): xdr.Operation {
  return new Contract(forwarder).call("sweep", new Address(asset).toScVal(), nativeToScVal(amount, { type: "i128" }));
}

/**
 * One pass of upkeep, which anyone may run and nobody has to be trusted to
 * run: submit the links that are due, then sweep whatever is waiting into the
 * wallet. The payer only pays fees. It never holds the money and cannot
 * choose where it goes.
 */
export async function tend(
  server: rpc.Server,
  network: Network,
  payer: Keypair,
  input: VerifyInput,
): Promise<{ before: Report; after: Report; actions: Action[] }> {
  const before = await verify(server, network, input);
  const actions: Action[] = [];
  if (before.status === "broken" || !before.forwarder) return { before, after: before, actions };

  for (const link of due(before)) {
    const tx = buildLink(link, network.passphrase);
    try {
      const landed = await submit(server, sponsored(tx, payer, network));
      actions.push({ kind: "link", index: link.index, ok: landed.ok, hash: landed.hash, ledger: landed.ledger });
    } catch (e) {
      if (!(e instanceof ChainError)) throw e;
      break;
    }
  }

  const middle = actions.length ? await verify(server, network, input) : before;
  for (const asset of middle.assets) {
    if (asset.waiting <= 0n || asset.armedUntil === null) continue;
    try {
      const swept = await invoke(server, network, payer, sweepCall(before.forwarder, asset.contract, asset.waiting));
      actions.push({ kind: "sweep", asset: asset.contract, amount: asset.waiting, ok: true, hash: swept.hash, ledger: swept.ledger });
    } catch (e) {
      actions.push({ kind: "sweep", asset: asset.contract, amount: asset.waiting, ok: false, reason: (e as Error).message });
    }
  }

  const extended = await extend(server, network, payer, middle);
  if (extended) actions.push(extended);

  const after = actions.length ? await verify(server, network, input) : before;
  return { before, after, actions };
}
