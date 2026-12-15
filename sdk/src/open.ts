import { Address, Asset, Keypair, Transaction, rpc, scValToNative } from "@stellar/stellar-sdk";
import { type LinkCosts, buildLink, chainFacts, linkSigner, packLink } from "./links.ts";
import { type Network, assetContract } from "./network.ts";
import { ChainError, invoke, latestLedger, maxEntryTtl, submit } from "./rpc.ts";
import { type ChainParams, type LinkPlan, endLedger, longestChain, plan } from "./schedule.ts";
import { type Padding, buildSetup, chainStartAt, deployForwarder, forwarderAddress, measureCosts } from "./setup.ts";

/** Ledgers setup is given to land. About two minutes. */
const SETUP_WINDOW = 24;

export type Shape = Pick<ChainParams, "periods" | "term" | "overlap" | "tail" | "spareSpan">;

export interface OpenInput {
  server: rpc.Server;
  network: Network;
  /** Deploys the forwarder, pays for setup and backs the account's reserves. */
  sponsor: Keypair;
  /** The smart wallet every deposit ends up in. */
  destination: string;
  /** Assets the address accepts. Lumens need no trustline, everything else gets one. */
  assets: Asset[];
  /** Hash of the forwarder code, already uploaded. */
  wasmHash: Uint8Array;
  /** Leave out for the longest chain the network allows, with spares. */
  shape?: Shape;
  padding?: Padding;
  /**
   * For tests that need to show the key is useless afterwards. Leave out
   * everywhere else, and a fresh key is made and dropped.
   */
  key?: Keypair;
  onStep?: (step: string) => void;
}

export interface Opened {
  deposit: string;
  forwarder: string;
  chainStart: bigint;
  plans: LinkPlan[];
  links: Transaction[];
  costs: { measured: LinkCosts; costs: LinkCosts }[];
  endLedger: number;
  deployHash: string;
  setupHash: string;
  setupLedger: number;
}

/**
 * Opens a deposit address for a wallet. The key for the new account is made
 * here, signs the setup transaction once and is never stored or returned.
 * After setup it could not sign anything anyway: `verify` checks that from
 * the chain alone, and an address should not be shown until it has.
 */
export async function open(input: OpenInput): Promise<Opened> {
  const { server, network, sponsor } = input;
  const step = input.onStep ?? (() => {});
  const key = input.key ?? Keypair.random();
  const deposit = key.publicKey();
  const assets = input.assets.map((a) => assetContract(a, network));
  const forwarder = forwarderAddress(network, sponsor.publicKey(), deposit);

  const now = await latestLedger(server);
  const shape =
    input.shape ??
    longestChain({
      startLedger: now,
      maxEntryTtl: await maxEntryTtl(server),
      assets: assets.length,
      spares: true,
    });
  const params: ChainParams = {
    startLedger: now,
    maxEntryTtl: input.shape ? await maxEntryTtl(server) : (shape as ChainParams).maxEntryTtl,
    assets: assets.length,
    periods: shape.periods,
    term: shape.term,
    overlap: shape.overlap,
    tail: shape.tail,
    spareSpan: shape.spareSpan,
  };
  const plans = plan(params);

  step("pricing an approval for each asset");
  const costs = [];
  for (const asset of assets) {
    costs.push(await measureCosts(server, network, { deposit, forwarder, asset, term: params.term }, input.padding));
  }

  const setupBy = now + SETUP_WINDOW;
  const chainStart = chainStartAt(setupBy + 1);
  const facts = chainFacts({ deposit, forwarder, assets, chainStart, costs: costs.map((c) => c.costs) }, plans);
  const links = facts.map((f) => buildLink(f, network.passphrase));

  step("deploying the forwarder with a record of every instruction");
  const deployed = await invoke(
    server,
    network,
    sponsor,
    deployForwarder({
      deployer: sponsor.publicKey(),
      wasmHash: input.wasmHash,
      deposit,
      destination: input.destination,
      assets,
      links: facts.map(packLink),
    }),
  );
  const at = deployed.returned ? Address.fromScVal(deployed.returned).toString() : scValToNative(deployed.returned!);
  if (at !== forwarder) throw new ChainError("the forwarder landed at an address the instructions do not name", { at, forwarder });

  step("creating the account and giving up its key");
  const setup = buildSetup({
    network,
    sponsor: await server.getAccount(sponsor.publicKey()),
    deposit,
    forwarder,
    chainStart,
    trustlines: input.assets.filter((a) => !a.isNative()),
    signers: links.map(linkSigner),
    maxLedger: setupBy,
  });
  setup.sign(sponsor, key);
  const landed = await submit(server, setup);
  if (!landed.ok) throw new ChainError("setup was included but failed, so no account exists", landed);

  return {
    deposit,
    forwarder,
    chainStart,
    plans,
    links,
    costs,
    endLedger: endLedger(plans),
    deployHash: deployed.hash,
    setupHash: landed.hash,
    setupLedger: landed.ledger,
  };
}
