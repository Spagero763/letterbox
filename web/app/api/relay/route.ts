import { Address, Asset, Operation, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { hex, submit } from "@letterbox/sdk";
import { as, network, ready, server, testDollar } from "@/lib/server/cast";
import { allow, body, reason } from "@/lib/server/http";
import { SMART_ACCOUNT_WASM } from "@/lib/wallet-config";

export const maxDuration = 120;

const refuse = (status: number, error: string) => Response.json({ success: false, error }, { status });

/** A passkey wallet cannot pay its own fee. This pays it, for two things only: creating a wallet and sending from one. */
function permitted(func: xdr.HostFunction): boolean {
  if (func.type === "hostFunctionTypeCreateContractV2") {
    const code = func.createContractV2.executable;
    return code.type === "contractExecutableWasm" && hex(code.wasmHash.value) === SMART_ACCOUNT_WASM;
  }
  if (func.type === "hostFunctionTypeInvokeContract") {
    const tokens = [Asset.native(), testDollar()].map((a) => a.contractId(network.passphrase));
    const call = func.invokeContract;
    return call.functionName.toString() === "transfer" && tokens.includes(Address.fromScAddress(call.contractAddress).toString());
  }
  return false;
}

export async function POST(request: Request) {
  if (!allow(request, "relay", 40, 3_600_000)) return refuse(429, "too many wallet transactions for one hour");
  const sent = await body(request);
  if (typeof sent.func !== "string" || !Array.isArray(sent.auth) || sent.auth.some((a) => typeof a !== "string")) {
    return refuse(400, "expected a host function and its authorisation entries");
  }
  let func: xdr.HostFunction;
  let auth: xdr.SorobanAuthorizationEntry[];
  try {
    func = xdr.HostFunction.fromXdr(sent.func, "base64");
    auth = (sent.auth as string[]).map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, "base64"));
  } catch {
    return refuse(400, "could not read the transaction");
  }
  if (!permitted(func)) return refuse(403, "this relay only creates wallets and sends the two demo assets");
  try {
    await ready();
    const landed = await as("relayer", async (relayer) => {
      const source = await server.getAccount(relayer.publicKey());
      const draft = new TransactionBuilder(source, { fee: "10000", networkPassphrase: network.passphrase })
        .addOperation(Operation.invokeHostFunction({ func, auth }))
        .setTimeout(120)
        .build();
      // Simulated here, after the wallet has signed, so the budget covers checking that signature.
      const sim = await server.simulateTransaction(draft);
      if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
      const tx = rpc.assembleTransaction(draft, sim).build();
      tx.sign(relayer);
      return submit(server, tx);
    });
    if (!landed.ok) return refuse(502, "the transaction was included but failed");
    return Response.json({ success: true, data: { hash: landed.hash, status: "confirmed" } });
  } catch (e) {
    return refuse(502, reason(e));
  }
}
