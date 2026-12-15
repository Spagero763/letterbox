import {
  Account,
  Address,
  Operation,
  SorobanDataBuilder,
  StrKey,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  scValToBigInt,
  xdr,
} from "@stellar/stellar-sdk";
import { base64 } from "./bytes.ts";
import type { LinkPlan } from "./schedule.ts";

/** The forwarder can only pay the wallet, so the approval is for everything. */
export const APPROVE_AMOUNT = (1n << 127n) - 1n;

/** What a link declares it may use. Fixed when the link is built, so it is padded. */
export interface LinkCosts {
  instructions: number;
  diskReadBytes: number;
  writeBytes: number;
  /** Stroops. Whoever submits the link puts this up and gets the unused part back. */
  resourceFee: bigint;
}

/** Everything a link says. A link is these facts and nothing else. */
export interface LinkFacts {
  deposit: string;
  forwarder: string;
  /** Contract address of the asset being approved. */
  asset: string;
  amount: bigint;
  liveUntil: number;
  sequence: bigint;
  /** Set on links that may jump over earlier ones that never landed. */
  minSequence: bigint | null;
  minLedger: number;
  maxLedger: number;
  inclusionFee: number;
  costs: LinkCosts;
}

export class LinkError extends Error {}

function need(ok: unknown, message: string): asserts ok {
  if (!ok) throw new LinkError(message);
}

function contractData(contract: string, key: xdr.ScVal, durability: xdr.ContractDataDurability): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({ contract: new Address(contract).toScAddress(), key, durability }),
  );
}

export function instanceKey(contract: string): xdr.LedgerKey {
  return contractData(contract, xdr.ScVal.scvLedgerKeyContractInstance(), xdr.ContractDataDurability.persistent);
}

/** Where an asset contract keeps what `from` has allowed `spender` to take. */
export function allowanceKey(asset: string, from: string, spender: string): xdr.LedgerKey {
  const pair = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("from"), val: new Address(from).toScVal() }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("spender"), val: new Address(spender).toScVal() }),
  ]);
  return contractData(
    asset,
    xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Allowance"), pair]),
    xdr.ContractDataDurability.temporary,
  );
}

function approveCall(f: Pick<LinkFacts, "deposit" | "forwarder" | "asset" | "amount" | "liveUntil">) {
  return new xdr.InvokeContractArgs({
    contractAddress: new Address(f.asset).toScAddress(),
    functionName: "approve",
    args: [
      new Address(f.deposit).toScVal(),
      new Address(f.forwarder).toScVal(),
      nativeToScVal(f.amount, { type: "i128" }),
      nativeToScVal(f.liveUntil, { type: "u32" }),
    ],
  });
}

/**
 * Builds the one transaction a link is: the deposit account approving the
 * forwarder on one asset, valid only inside a ledger window, authorised by
 * nothing but being the transaction's own source. It carries no signature.
 * The account accepts it because its hash was made a signer at setup.
 */
export function buildLink(f: LinkFacts, passphrase: string): Transaction {
  const call = approveCall(f);
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call),
      subInvocations: [],
    }),
  });
  const data = new SorobanDataBuilder()
    .setFootprint([instanceKey(f.asset)], [allowanceKey(f.asset, f.deposit, f.forwarder)])
    .setResources(f.costs.instructions, f.costs.diskReadBytes, f.costs.writeBytes)
    .setResourceFee(f.costs.resourceFee)
    .build();
  const builder = new TransactionBuilder(new Account(f.deposit, (f.sequence - 1n).toString()), {
    fee: f.inclusionFee.toString(),
    networkPassphrase: passphrase,
    timebounds: { minTime: 0, maxTime: 0 },
    ledgerbounds: { minLedger: f.minLedger, maxLedger: f.maxLedger },
    ...(f.minSequence === null ? {} : { minAccountSequence: f.minSequence.toString() }),
    sorobanData: data,
  });
  builder.addOperation(Operation.invokeHostFunction({ func: xdr.HostFunction.hostFunctionTypeInvokeContract(call), auth: [auth] }));
  return builder.build();
}

export function encodeLink(tx: Transaction): Uint8Array {
  return tx.toEnvelope().toXDR();
}

/** The signer the deposit account must hold for this link to be accepted. */
export function linkSigner(tx: Transaction): string {
  return StrKey.encodePreAuthTx(tx.hash());
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/**
 * Reads a link back from its bytes and refuses anything that is not exactly an
 * approval of the shape `buildLink` makes. The facts are pulled out, the link
 * is rebuilt from them alone, and the two must match byte for byte, so nothing
 * can ride along in a field this function forgot to look at.
 */
export function readLink(bytes: Uint8Array, passphrase: string): { facts: LinkFacts; tx: Transaction } {
  let tx: Transaction;
  try {
    const parsed = TransactionBuilder.fromXDR(base64(bytes), passphrase);
    need(parsed instanceof Transaction, "a link is a plain transaction");
    tx = parsed;
  } catch (e) {
    if (e instanceof LinkError) throw e;
    throw new LinkError("not a transaction");
  }
  const envelope = tx.toEnvelope();
  need(envelope.type === "envelopeTypeTx", "a link is a plain transaction");
  const body = envelope.v1.tx;
  need(envelope.v1.signatures.length === 0, "a link carries no signature");
  need(body.sourceAccount.type === "keyTypeEd25519", "the source must be a plain account");
  need(body.operations.length === 1, "a link has exactly one operation");
  const op = body.operations[0]!;
  need(op.sourceAccount === null, "the operation must not name its own source");
  need(op.body.type === "invokeHostFunction", "a link only calls a contract");
  const invoke = op.body.invokeHostFunctionOp;
  need(invoke.hostFunction.type === "hostFunctionTypeInvokeContract", "a link only calls a contract");
  const call = invoke.hostFunction.invokeContract;
  need(call.functionName.toString() === "approve", "a link only calls approve");
  need(call.args.length === 4, "approve takes four arguments");
  const [from, spender, amount, liveUntil] = call.args as [xdr.ScVal, xdr.ScVal, xdr.ScVal, xdr.ScVal];
  need(from.type === "scvAddress" && spender.type === "scvAddress", "approve takes two addresses");
  need(amount.type === "scvI128" && liveUntil.type === "scvU32", "approve takes an amount and a ledger");
  need(body.cond.type === "precondV2", "a link is bound to a ledger window");
  const cond = body.cond.v2;
  need(cond.ledgerBounds !== null, "a link is bound to a ledger window");
  need(body.ext.type === "sorobanData", "a link declares its resources");
  const soroban = body.ext.sorobanData;

  const deposit = tx.source;
  const facts: LinkFacts = {
    deposit,
    forwarder: Address.fromScVal(spender).toString(),
    asset: Address.fromScAddress(call.contractAddress).toString(),
    amount: scValToBigInt(amount),
    liveUntil: liveUntil.value,
    sequence: body.seqNum,
    minSequence: cond.minSeqNum,
    minLedger: cond.ledgerBounds.minLedger,
    maxLedger: cond.ledgerBounds.maxLedger,
    inclusionFee: body.fee - Number(soroban.resourceFee),
    costs: {
      instructions: soroban.resources.instructions,
      diskReadBytes: soroban.resources.diskReadBytes,
      writeBytes: soroban.resources.writeBytes,
      resourceFee: soroban.resourceFee,
    },
  };
  need(Address.fromScVal(from).toString() === deposit, "the approval must come from the source account");
  need(StrKey.isValidContract(facts.forwarder) && StrKey.isValidContract(facts.asset), "asset and spender are contracts");
  need(facts.inclusionFee > 0, "the fee must cover the declared resources");

  let rebuilt: Uint8Array;
  try {
    rebuilt = encodeLink(buildLink(facts, passphrase));
  } catch {
    throw new LinkError("not a link this library would build");
  }
  need(sameBytes(rebuilt, bytes), "the link carries something beyond a plain approval");
  return { facts, tx };
}

export interface ChainSpec {
  passphrase: string;
  deposit: string;
  forwarder: string;
  /** Asset contracts, in the order the forwarder lists them. */
  assets: string[];
  /** The sequence number setup leaves the account at. Link `i` uses this plus `i + 1`. */
  chainStart: bigint;
  /** One entry per asset. */
  costs: LinkCosts[];
  inclusionFee?: number;
}

export function buildChain(spec: ChainSpec, plans: LinkPlan[]): Transaction[] {
  need(spec.assets.length === spec.costs.length, "one cost per asset");
  return plans.map((p) => {
    const asset = spec.assets[p.asset];
    const costs = spec.costs[p.asset];
    need(asset && costs, "the plan names an asset the chain does not have");
    return buildLink(
      {
        deposit: spec.deposit,
        forwarder: spec.forwarder,
        asset,
        amount: APPROVE_AMOUNT,
        liveUntil: p.liveUntil,
        sequence: spec.chainStart + BigInt(p.index) + 1n,
        minSequence: p.skips ? spec.chainStart : null,
        minLedger: p.minLedger,
        maxLedger: p.maxLedger,
        inclusionFee: spec.inclusionFee ?? 100,
        costs,
      },
      spec.passphrase,
    );
  });
}
