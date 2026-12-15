import { Asset, Keypair, hash } from "@stellar/stellar-sdk";
import { FORWARDER_WASM_HASH, deployWallet, instanceKey, open, unhex, walletAddress } from "@letterbox/sdk";
import { as, keyOf, network, ready, server, testDollar } from "./cast";

/**
 * One standing address the home page can show and pay, so every number on it
 * is read from the chain. Its wallet is a smart account with a plain key as
 * signer. Its deposit key is derived from the service seed so the address is
 * the same after a restart. That key is as dead as any other: verify proves it.
 */
function derived(tag: string): Keypair {
  return Keypair.fromRawEd25519Seed(Buffer.from(hash(new Uint8Array([...keyOf("sponsor").rawSecretKey(), ...new TextEncoder().encode(tag)]))));
}

export interface Specimen {
  deposit: string;
  wallet: string;
}

const holder = globalThis as { letterboxSpecimen?: Promise<Specimen> | null };

async function make(): Promise<Specimen> {
  await ready();
  const owner = derived("specimen owner");
  const depositKey = derived("specimen deposit");
  const sponsor = keyOf("sponsor").publicKey();
  const wallet = walletAddress(network, sponsor, owner);
  const deposit = depositKey.publicKey();

  const found = await server.getLedgerEntries(instanceKey(wallet));
  if (found.entries.length === 0) await as("sponsor", (key) => deployWallet(server, network, key, owner));
  const exists = await server.getAccount(deposit).then(
    () => true,
    () => false,
  );
  if (!exists) {
    await as("sponsor", (key) =>
      open({
        server,
        network,
        sponsor: key,
        destination: wallet,
        assets: [testDollar(), Asset.native()],
        wasmHash: unhex(FORWARDER_WASM_HASH),
        key: depositKey,
      }),
    );
  }
  return { deposit, wallet };
}

export function specimen(): Promise<Specimen> {
  holder.letterboxSpecimen ??= make().catch((e) => {
    holder.letterboxSpecimen = null;
    throw e;
  });
  return holder.letterboxSpecimen;
}
