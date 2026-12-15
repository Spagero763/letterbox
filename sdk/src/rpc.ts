import {
  FeeBumpTransaction,
  Keypair,
  Transaction,
  TransactionBuilder,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { hex } from "./bytes.ts";
import type { Network } from "./network.ts";

export class ChainError extends Error {
  constructor(
    message: string,
    readonly detail?: unknown,
  ) {
    super(message);
  }
}

export function connect(network: Network): rpc.Server {
  return new rpc.Server(network.rpcUrl);
}

export async function latestLedger(server: rpc.Server): Promise<number> {
  return (await server.getLatestLedger()).sequence;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Resolves once the network has closed `ledger`. */
export async function waitForLedger(server: rpc.Server, ledger: number, onTick?: (now: number) => void): Promise<number> {
  for (;;) {
    const now = await latestLedger(server);
    if (now >= ledger) return now;
    onTick?.(now);
    await sleep(Math.min(5_000, Math.max(1_000, (ledger - now) * 2_500)));
  }
}

export interface Landed {
  hash: string;
  ledger: number;
  ok: boolean;
  response: rpc.Api.GetTransactionResponse;
}

/**
 * Sends a transaction and waits until it is in a ledger. A transaction that
 * was included but failed comes back with `ok: false`. One that never made it
 * into a ledger throws.
 */
export async function submit(server: rpc.Server, tx: Transaction | FeeBumpTransaction): Promise<Landed> {
  const hash = hex(tx.hash());
  for (let attempt = 0; ; attempt++) {
    const sent = await server.sendTransaction(tx);
    if (sent.status === "PENDING" || sent.status === "DUPLICATE") break;
    if (sent.status === "TRY_AGAIN_LATER" && attempt < 10) {
      await sleep(2_000);
      continue;
    }
    throw new ChainError(`the network refused the transaction: ${describeRefusal(sent)}`, sent);
  }
  const response = await server.pollTransaction(hash, { attempts: 60, sleepStrategy: () => 1_000 });
  if (response.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
    throw new ChainError("the transaction was sent but never reached a ledger", { hash });
  }
  return {
    hash,
    ledger: response.ledger,
    ok: response.status === rpc.Api.GetTransactionStatus.SUCCESS,
    response,
  };
}

function describeRefusal(sent: rpc.Api.SendTransactionResponse): string {
  const result = sent.errorResult?.result;
  if (!result) return sent.status;
  if (result.type === "txFeeBumpInnerFailed") return `inner ${result.innerResultPair.result.result.type}`;
  return result.type;
}

/** The code the network gave for refusing a transaction outright, such as `txBadSeq`. */
export async function refusal(server: rpc.Server, tx: Transaction | FeeBumpTransaction): Promise<string | null> {
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") return describeRefusal(sent);
  if (sent.status === "TRY_AGAIN_LATER") return "tryAgainLater";
  return null;
}

/** Simulates a contract call, fills in what it needs, signs and submits it. */
export async function invoke(
  server: rpc.Server,
  network: Network,
  signer: Keypair,
  op: xdr.Operation,
): Promise<Landed & { returned: xdr.ScVal | undefined }> {
  const source = await server.getAccount(signer.publicKey());
  const draft = new TransactionBuilder(source, { fee: "1000", networkPassphrase: network.passphrase })
    .addOperation(op)
    .setTimeout(120)
    .build();
  const sim = await server.simulateTransaction(draft);
  if (rpc.Api.isSimulationError(sim)) throw new ChainError(`simulation failed: ${sim.error}`, sim);
  const tx = rpc.assembleTransaction(draft, sim).build();
  tx.sign(signer);
  const landed = await submit(server, tx);
  if (!landed.ok) throw new ChainError("the contract call failed on chain", landed);
  const returned =
    landed.response.status === rpc.Api.GetTransactionStatus.SUCCESS ? landed.response.returnValue : undefined;
  return { ...landed, returned };
}

/** Builds, signs and submits a classic transaction. */
export async function send(
  server: rpc.Server,
  network: Network,
  signers: Keypair[],
  ops: xdr.Operation[],
): Promise<Landed> {
  const source = await server.getAccount(signers[0]!.publicKey());
  const builder = new TransactionBuilder(source, { fee: "1000", networkPassphrase: network.passphrase });
  for (const op of ops) builder.addOperation(op);
  const tx = builder.setTimeout(120).build();
  for (const signer of signers) tx.sign(signer);
  return submit(server, tx);
}

/** Wraps a transaction so someone else pays for it. */
export function sponsored(inner: Transaction, payer: Keypair, network: Network, feePerOp = 1_000): FeeBumpTransaction {
  const bump = TransactionBuilder.buildFeeBumpTransaction(payer, feePerOp.toString(), inner, network.passphrase);
  bump.sign(payer);
  return bump;
}

export async function maxEntryTtl(server: rpc.Server): Promise<number> {
  const key = xdr.LedgerKey.configSetting(
    new xdr.LedgerKeyConfigSetting({ configSettingId: xdr.ConfigSettingId.configSettingStateArchival }),
  );
  const found = await server.getLedgerEntries(key);
  const data = found.entries[0]?.val;
  if (data?.type !== "configSetting" || data.configSetting.type !== "configSettingStateArchival") {
    throw new ChainError("could not read the network's entry lifetime setting");
  }
  return data.configSetting.stateArchivalSettings.maxEntryTtl;
}
