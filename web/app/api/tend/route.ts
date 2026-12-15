import { StrKey } from "@stellar/stellar-sdk";
import { tend } from "@letterbox/sdk";
import { as, network, ready, server } from "@/lib/server/cast";
import { allow, body, fail, reason } from "@/lib/server/http";

export const maxDuration = 120;

/** One pass of upkeep, paid for by this service. `npm run keeper` does the same from anyone's machine. */
export async function POST(request: Request) {
  if (!allow(request, "tend", 240, 3_600_000)) return fail(429, "slow down");
  const { deposit } = await body(request);
  if (typeof deposit !== "string" || !StrKey.isValidEd25519PublicKey(deposit)) return fail(400, "deposit must be a G address");
  try {
    await ready();
    const pass = await as("keeper", (keeper) => tend(server, network, keeper, { deposit }));
    return Response.json({
      status: pass.after.status,
      actions: pass.actions.map((a) => (a.kind === "sweep" ? { ...a, amount: a.amount.toString() } : a)),
    });
  } catch (e) {
    return fail(502, reason(e));
  }
}
