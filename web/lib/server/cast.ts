import { Asset, Keypair, Operation, hash, xdr } from "@stellar/stellar-sdk";
import {
  FORWARDER_WASM_BASE64,
  FORWARDER_WASM_HASH,
  TESTNET,
  connect,
  instanceKey,
  invoke,
  send,
  unhex,
} from "@letterbox/sdk";

export const network = TESTNET;
export const server = connect(network);

/**
 * The jobs this service does on testnet, each with its own account so they
 * never fight over a sequence number.
 *   sponsor   opens deposit addresses and backs their reserves
 *   relayer   pays the fee when a passkey wallet is created or sends
 *   exchange  stands in for an exchange hot wallet: an ordinary account holding lumens and test dollars
 *   issuer    issues the test dollar and does nothing else
 *   keeper    runs upkeep when a page asks for it
 */
export type Role = "sponsor" | "relayer" | "exchange" | "issuer" | "keeper";
const ROLES: Role[] = ["sponsor", "relayer", "exchange", "issuer", "keeper"];
const FLOAT = 1_000_000;

interface State {
  seed: Uint8Array;
  ready: Promise<void> | null;
  queues: Map<Role, Promise<unknown>>;
}
const holder = globalThis as { letterbox?: State };

function state(): State {
  if (!holder.letterbox) {
    const given = process.env.LETTERBOX_SEED;
    if (given && !/^[0-9a-f]{64}$/i.test(given)) throw new Error("LETTERBOX_SEED must be 64 hex characters");
    // With no seed set, every start makes fresh testnet accounts and forgets them on exit.
    const seed = given ? unhex(given) : crypto.getRandomValues(new Uint8Array(32));
    holder.letterbox = { seed, ready: null, queues: new Map() };
  }
  return holder.letterbox;
}

export function keyOf(role: Role): Keypair {
  const { seed } = state();
  const tagged = new Uint8Array([...seed, ...new TextEncoder().encode(role)]);
  return Keypair.fromRawEd25519Seed(Buffer.from(hash(tagged)));
}

export function testDollar(): Asset {
  return new Asset("USD", keyOf("issuer").publicKey());
}

/**
 * Runs one job at a time per role. If another copy of this service used the
 * same account in the meantime the network answers txBadSeq, and the job is
 * tried again from the top with a fresh sequence number.
 */
export function as<T>(role: Role, work: (key: Keypair) => Promise<T>): Promise<T> {
  const { queues } = state();
  const attempt = async (): Promise<T> => {
    for (let tries = 0; ; tries++) {
      try {
        return await work(keyOf(role));
      } catch (e) {
        if (tries >= 3 || !(e instanceof Error) || !e.message.includes("txBadSeq")) throw e;
        await new Promise((r) => setTimeout(r, 1_500 * (tries + 1)));
      }
    }
  };
  const run = (queues.get(role) ?? Promise.resolve()).then(attempt, attempt);
  queues.set(role, run.catch(() => {}));
  return run;
}

async function prepare(): Promise<void> {
  await Promise.all(
    ROLES.map(async (role) => {
      const address = keyOf(role).publicKey();
      try {
        await server.getAccount(address);
      } catch {
        await server.fundAddress(address);
      }
    }),
  );
  const code = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: unhex(FORWARDER_WASM_HASH) }));
  const dollar = instanceKey(testDollar().contractId(network.passphrase));
  const found = await server.getLedgerEntries(code, dollar);
  const have = new Set(found.entries.map((e) => e.key.type));
  if (!have.has("contractCode")) {
    await as("sponsor", (key) =>
      invoke(server, network, key, Operation.uploadContractWasm({ wasm: Buffer.from(FORWARDER_WASM_BASE64, "base64") })),
    );
  }
  if (!have.has("contractData")) {
    await as("issuer", (key) => invoke(server, network, key, Operation.createStellarAssetContract({ asset: testDollar() })));
  }
  // The exchange holds its dollars on a trustline like any other account, so what it sends is a plain payment.
  const exchange = keyOf("exchange").publicKey();
  const held = await server.getAssetBalance(exchange, testDollar(), network.passphrase).catch(() => null);
  if (Number(held?.balanceEntry?.amount ?? 0) < (FLOAT / 10) * 1e7) {
    await as("exchange", (key) =>
      send(server, network, [key, keyOf("issuer")], [
        Operation.changeTrust({ asset: testDollar() }),
        Operation.payment({ source: keyOf("issuer").publicKey(), destination: exchange, asset: testDollar(), amount: String(FLOAT) }),
      ]),
    );
  }
}

/** Resolves once the accounts exist, the forwarder code is on the network and the test dollar has its contract. */
export function ready(): Promise<void> {
  const s = state();
  s.ready ??= prepare().catch((e) => {
    s.ready = null;
    throw e;
  });
  return s.ready;
}
