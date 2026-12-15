import {
  Address,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { unhex } from "./bytes.ts";
import type { Network } from "./network.ts";
import { ChainError, type Landed, invoke, latestLedger, submit } from "./rpc.ts";
import { contractAddress } from "./setup.ts";

// The smart account contract and Ed25519 verifier OpenZeppelin publishes on testnet.
// A wallet made here is the same contract a passkey wallet is, with a plain key as
// its signer, so scripts and tests can drive one without a browser.
const SMART_ACCOUNT_WASM = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
const ED25519_VERIFIER = "CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4";

/** Where `deployWallet` puts the wallet for this payer and owner. */
export function walletAddress(network: Network, payer: string, owner: Keypair): string {
  return contractAddress(network, payer, hash(owner.rawPublicKey()));
}

const field = (name: string, val: xdr.ScVal) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val });

function signerOf(owner: Keypair): xdr.ScVal {
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("External"),
    new Address(ED25519_VERIFIER).toScVal(),
    xdr.ScVal.scvBytes(owner.rawPublicKey()),
  ]);
}

/** Deploys a smart account whose one signer is `owner`. In the app the signer is a passkey instead. */
export async function deployWallet(server: rpc.Server, network: Network, payer: Keypair, owner: Keypair): Promise<string> {
  const deployed = await invoke(
    server,
    network,
    payer,
    Operation.createCustomContract({
      address: new Address(payer.publicKey()),
      wasmHash: unhex(SMART_ACCOUNT_WASM),
      salt: hash(owner.rawPublicKey()),
      constructorArgs: [xdr.ScVal.scvVec([signerOf(owner)]), xdr.ScVal.scvMap([])],
    }),
  );
  return Address.fromScVal(deployed.returned!).toString();
}

/** The wallet's owner moves `amount` of an asset out of the wallet. `payer` only pays the fee. */
export async function spend(
  server: rpc.Server,
  network: Network,
  payer: Keypair,
  owner: Keypair,
  wallet: string,
  input: { asset: string; to: string; amount: bigint },
): Promise<Landed> {
  const call = new Contract(input.asset).call(
    "transfer",
    new Address(wallet).toScVal(),
    new Address(input.to).toScVal(),
    nativeToScVal(input.amount, { type: "i128" }),
  );
  const build = async (op: xdr.Operation) =>
    new TransactionBuilder(await server.getAccount(payer.publicKey()), { fee: "1000", networkPassphrase: network.passphrase })
      .addOperation(op)
      .setTimeout(120)
      .build();
  const simulate = async (op: xdr.Operation) => {
    const draft = await build(op);
    const sim = await server.simulateTransaction(draft);
    if (rpc.Api.isSimulationError(sim)) throw new ChainError(`simulation failed: ${sim.error}`, sim);
    return { draft, sim };
  };

  const first = await simulate(call);
  const entry = first.sim.result?.auth[0];
  if (!entry || entry.credentials.type === "sorobanCredentialsSourceAccount") throw new ChainError("the wallet was not asked to authorise");
  const asked = entry.credentials.value as xdr.SorobanAddressCredentials;
  const expires = (await latestLedger(server)) + 100;
  const payload = hash(
    xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
      new xdr.HashIdPreimageSorobanAuthorization({
        networkId: hash(new TextEncoder().encode(network.passphrase)),
        nonce: asked.nonce,
        signatureExpirationLedger: expires,
        invocation: entry.rootInvocation,
      }),
    ).toXDR(),
  );

  const rules = xdr.ScVal.scvVec([xdr.ScVal.scvU32(0)]);
  const preimage = xdr.ScVal.scvMap([
    field("account", new Address(wallet).toScVal()),
    field("context_rule_ids", rules),
    field("signature_payload", xdr.ScVal.scvBytes(payload)),
  ]);
  const digest = scValToNative((await simulate(new Contract(wallet).call("auth_digest", preimage))).sim.result!.retval) as Uint8Array;
  const signature = xdr.ScVal.scvMap([
    field("context_rule_ids", rules),
    field("signers", xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: signerOf(owner), val: xdr.ScVal.scvBytes(owner.sign(digest)) })])),
  ]);
  const signed = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({ address: asked.address, nonce: asked.nonce, signatureExpirationLedger: expires, signature }),
    ),
    rootInvocation: entry.rootInvocation,
  });

  const body = call.body;
  if (body.type !== "invokeHostFunction") throw new ChainError("unreachable");
  const final = await simulate(Operation.invokeHostFunction({ func: body.invokeHostFunctionOp.hostFunction, auth: [signed] }));
  const tx = rpc.assembleTransaction(final.draft, final.sim).build();
  tx.sign(payer);
  return submit(server, tx);
}
