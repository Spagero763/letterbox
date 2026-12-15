import {
  Account,
  Address,
  Asset,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { APPROVE_AMOUNT, type LinkCosts, allowanceKey, buildLink, instanceKey } from "./links.ts";
import type { Network } from "./network.ts";
import { ChainError, latestLedger } from "./rpc.ts";

/** Each deposit account gets its own forwarder, so the salt is the account. */
export function forwarderSalt(deposit: string): Uint8Array {
  return hash(StrKey.decodeEd25519PublicKey(deposit));
}

/** The address a contract gets when `deployer` creates it with `salt`. */
export function contractAddress(network: Network, deployer: string, salt: Uint8Array): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(new TextEncoder().encode(network.passphrase)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({ address: new Address(deployer).toScAddress(), salt }),
      ),
    }),
  );
  return StrKey.encodeContract(hash(preimage.toXDR()));
}

/**
 * The address a forwarder will have before it exists. It depends only on who
 * deploys it and the salt, which is what lets the links name it first and the
 * forwarder store the links second.
 */
export function forwarderAddress(network: Network, deployer: string, deposit: string): string {
  return contractAddress(network, deployer, forwarderSalt(deposit));
}

/**
 * Name of the data entry on a deposit account that holds its forwarder's
 * contract id. With it an address explains itself: nobody has to remember who
 * deployed what, and it still reads correctly if the sponsor walks away.
 */
export const POINTER = "letterbox";

export function deployForwarder(input: {
  deployer: string;
  wasmHash: Uint8Array;
  deposit: string;
  destination: string;
  assets: string[];
  links: Uint8Array[];
}): xdr.Operation {
  return Operation.createCustomContract({
    address: new Address(input.deployer),
    wasmHash: input.wasmHash,
    salt: forwarderSalt(input.deposit),
    constructorArgs: [
      new Address(input.deposit).toScVal(),
      new Address(input.destination).toScVal(),
      xdr.ScVal.scvVec(input.assets.map((a) => new Address(a).toScVal())),
      xdr.ScVal.scvVec(input.links.map((l) => xdr.ScVal.scvBytes(l))),
    ],
  });
}

/**
 * A new account's sequence number is its creation ledger shifted left 32 bits,
 * which nobody knows in advance. Setup bumps it to a number that is known:
 * the first sequence of a ledger a little in the future. Setup must land
 * before that ledger, or the bump would do nothing.
 */
export function chainStartAt(ledger: number): bigint {
  return BigInt(ledger) << 32n;
}

export interface SetupInput {
  network: Network;
  /** Pays for everything and backs every reserve. Loaded with its current sequence. */
  sponsor: Account;
  deposit: string;
  /** Written onto the account so `verify` can find it from the address alone. */
  forwarder: string;
  chainStart: bigint;
  /** Classic assets the account must be able to hold, besides lumens. */
  trustlines: Asset[];
  /** Pre-authorised transaction signers, one per link. */
  signers: string[];
  /** Last ledger setup may land in. Must be below the ledger `chainStart` was made from. */
  maxLedger: number;
  fee?: number;
}

/**
 * One transaction that creates the deposit account with nothing in it, fixes
 * its sequence number, records its forwarder, opens its trustlines, installs
 * the links as its only signers and then sets the weight of its own key to zero. All of it happens
 * or none of it does. It needs two signatures: the sponsor's, and the deposit
 * key's for the last time.
 */
export function buildSetup(input: SetupInput): Transaction {
  const { deposit } = input;
  if (chainStartAt(input.maxLedger) >= input.chainStart) {
    throw new ChainError("setup could land after the sequence number it fixes");
  }
  const builder = new TransactionBuilder(input.sponsor, {
    fee: (input.fee ?? 1_000).toString(),
    networkPassphrase: input.network.passphrase,
    timebounds: { minTime: 0, maxTime: 0 },
    ledgerbounds: { minLedger: 0, maxLedger: input.maxLedger },
  });
  builder.addOperation(Operation.beginSponsoringFutureReserves({ sponsoredId: deposit }));
  builder.addOperation(Operation.createAccount({ destination: deposit, startingBalance: "0" }));
  builder.addOperation(Operation.bumpSequence({ bumpTo: input.chainStart.toString(), source: deposit }));
  builder.addOperation(
    Operation.manageData({ name: POINTER, value: Buffer.from(StrKey.decodeContract(input.forwarder)), source: deposit }),
  );
  for (const asset of input.trustlines) {
    builder.addOperation(Operation.changeTrust({ asset, source: deposit }));
  }
  for (const signer of input.signers) {
    builder.addOperation(
      Operation.setOptions({
        signer: { preAuthTx: StrKey.decodePreAuthTx(signer), weight: 1 },
        source: deposit,
      }),
    );
  }
  builder.addOperation(Operation.endSponsoringFutureReserves({ source: deposit }));
  builder.addOperation(
    Operation.setOptions({ masterWeight: 0, lowThreshold: 1, medThreshold: 1, highThreshold: 1, source: deposit }),
  );
  return builder.build();
}

export interface Padding {
  /** Multiplier on measured instructions. */
  instructions: number;
  /** Bytes added to the measured write size. */
  writeBytes: number;
  /** Multiplier on the measured fee. */
  fee: number;
  /** Stroops. The declared fee is never below this. */
  feeFloor: bigint;
}

/**
 * A link is used long after it is built and cannot be rebuilt, so it declares
 * far more than an approval costs today. The submitter gets the unused fee back.
 */
export const DEFAULT_PADDING: Padding = {
  instructions: 4,
  writeBytes: 600,
  fee: 20,
  feeFloor: 20_000_000n,
};

function sameKeys(a: xdr.LedgerKey[], b: xdr.LedgerKey[]): boolean {
  const flat = (keys: xdr.LedgerKey[]) => keys.map((k) => k.toXDR("base64")).sort();
  return JSON.stringify(flat(a)) === JSON.stringify(flat(b));
}

/**
 * Asks the network what an approval for the longest term costs right now and
 * pads it. Also checks that the footprint the network reports is the one
 * `buildLink` writes by hand. A link with the wrong footprint would fail and
 * burn its signer, and by then there would be no fixing it.
 */
export async function measureCosts(
  server: rpc.Server,
  network: Network,
  input: { deposit: string; forwarder: string; asset: string; term: number },
  padding: Padding = DEFAULT_PADDING,
): Promise<{ costs: LinkCosts; measured: LinkCosts }> {
  const now = await latestLedger(server);
  const probe = buildLink(
    {
      deposit: input.deposit,
      forwarder: input.forwarder,
      asset: input.asset,
      amount: APPROVE_AMOUNT,
      liveUntil: now + input.term,
      sequence: 1n,
      minSequence: null,
      minLedger: 0,
      maxLedger: now + input.term,
      inclusionFee: 100,
      costs: { instructions: 0, diskReadBytes: 0, writeBytes: 0, resourceFee: 1n },
    },
    network.passphrase,
  );
  const sim = await server.simulateTransaction(probe);
  if (rpc.Api.isSimulationError(sim)) throw new ChainError(`could not price an approval: ${sim.error}`, sim);
  if (rpc.Api.isSimulationRestore(sim)) throw new ChainError("the asset contract is archived and must be restored first");
  const data = sim.transactionData.build();
  const footprint = data.resources.footprint;
  if (
    !sameKeys(footprint.readOnly, [instanceKey(input.asset)]) ||
    !sameKeys(footprint.readWrite, [allowanceKey(input.asset, input.deposit, input.forwarder)])
  ) {
    throw new ChainError("an approval touches ledger entries this library does not expect", {
      readOnly: footprint.readOnly.map((k) => k.toXDR("base64")),
      readWrite: footprint.readWrite.map((k) => k.toXDR("base64")),
    });
  }
  const measured: LinkCosts = {
    instructions: data.resources.instructions,
    diskReadBytes: data.resources.diskReadBytes,
    writeBytes: data.resources.writeBytes,
    resourceFee: BigInt(sim.minResourceFee),
  };
  const fee = measured.resourceFee * BigInt(padding.fee);
  return {
    measured,
    costs: {
      instructions: measured.instructions * padding.instructions,
      diskReadBytes: measured.diskReadBytes,
      writeBytes: measured.writeBytes + padding.writeBytes,
      resourceFee: fee > padding.feeFloor ? fee : padding.feeFloor,
    },
  };
}
