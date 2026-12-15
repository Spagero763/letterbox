"use client";

import type { SmartAccountKit } from "smart-account-kit";
import { SMART_ACCOUNT_WASM, WEBAUTHN_VERIFIER } from "./wallet-config";

let made: Promise<SmartAccountKit> | null = null;

/** The passkey wallet kit, loaded only when a page needs a wallet. Keys stay in the browser's passkey store. */
function kit(): Promise<SmartAccountKit> {
  made ??= (async () => {
    const [{ SmartAccountKit, IndexedDBStorage }, { TESTNET }] = await Promise.all([import("smart-account-kit"), import("@letterbox/sdk")]);
    return new SmartAccountKit({
      rpcUrl: TESTNET.rpcUrl,
      networkPassphrase: TESTNET.passphrase,
      accountWasmHash: SMART_ACCOUNT_WASM,
      webauthnVerifierAddress: WEBAUTHN_VERIFIER,
      relayerUrl: `${window.location.origin}/api/relay`,
      storage: new IndexedDBStorage(),
      indexerUrl: false,
      rpName: "Letterbox",
    });
  })();
  return made;
}

export function passkeysWork(): boolean {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function";
}

/** The wallet this browser made earlier, if it still remembers one. Never prompts. */
export async function restore(): Promise<string | null> {
  if (!passkeysWork()) return null;
  try {
    return (await (await kit()).connectWallet())?.contractId ?? null;
  } catch {
    return null;
  }
}

/** Makes a passkey and deploys a wallet for it. The relay pays the fee. */
export async function create(name: string): Promise<string> {
  const made = await (await kit()).createWallet("Letterbox", name, { autoSubmit: true });
  if (made.submitResult && !made.submitResult.success) throw new Error(made.submitResult.error.message);
  return made.contractId;
}

/** Asks for a passkey this browser already has. */
export async function signIn(): Promise<string | null> {
  return (await (await kit()).connectWallet({ prompt: true }))?.contractId ?? null;
}

/** Sends from the connected wallet. `amount` is in whole units of the token. */
export async function sendFrom(token: string, to: string, amount: number): Promise<{ hash: string; ledger?: number }> {
  const result = await (await kit()).transfer(token, to, amount);
  if (!result.success) throw new Error(result.error.message);
  return { hash: result.hash, ledger: result.ledger };
}

export async function forget(): Promise<void> {
  await (await kit()).disconnect();
}
