import { keyOf, network, ready, testDollar } from "@/lib/server/cast";
import { fail, reason } from "@/lib/server/http";
import { specimen } from "@/lib/server/specimen";

export const maxDuration = 120;

export async function GET() {
  let shown;
  try {
    await ready();
    shown = await specimen();
  } catch (e) {
    return fail(503, `testnet is not answering: ${reason(e)}`);
  }
  const dollar = testDollar();
  return Response.json({
    network: network.name,
    exchange: keyOf("exchange").publicKey(),
    sponsor: keyOf("sponsor").publicKey(),
    specimen: shown,
    dollar: { code: dollar.code, issuer: dollar.issuer, contract: dollar.contractId(network.passphrase) },
  });
}
