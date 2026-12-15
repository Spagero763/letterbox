import { Asset, Operation, StrKey } from "@stellar/stellar-sdk";
import { send, verify } from "@letterbox/sdk";
import { as, network, ready, server, testDollar } from "@/lib/server/cast";
import { allow, body, fail, reason } from "@/lib/server/http";

export const maxDuration = 60;

const LIMIT: Record<string, number> = { XLM: 50, USD: 500 };

/** The stand-in exchange pays out a withdrawal: one ordinary payment to a G address. */
export async function POST(request: Request) {
  if (!allow(request, "pay", 30, 3_600_000)) return fail(429, "the stand-in exchange has paid out enough for one hour");
  const { deposit, asset, amount } = await body(request);
  if (typeof deposit !== "string" || !StrKey.isValidEd25519PublicKey(deposit)) return fail(400, "deposit must be a G address");
  if (asset !== "XLM" && asset !== "USD") return fail(400, "asset must be XLM or USD");
  const units = Number(amount);
  if (!Number.isFinite(units) || units <= 0 || units > LIMIT[asset]!) return fail(400, `amount must be between 0 and ${LIMIT[asset]}`);
  try {
    await ready();
    // Only pays addresses this code can check, so the route is not a general faucet.
    const report = await verify(server, network, { deposit });
    if (report.status === "broken") return fail(400, "that address does not pass verification");
    const paid = await as("exchange", (exchange) =>
      send(server, network, [exchange], [
        Operation.payment({
          destination: deposit,
          asset: asset === "XLM" ? Asset.native() : testDollar(),
          amount: units.toFixed(7),
        }),
      ]),
    );
    return Response.json({ ok: paid.ok, hash: paid.hash, ledger: paid.ledger });
  } catch (e) {
    return fail(502, reason(e));
  }
}
