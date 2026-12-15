import { Asset, StrKey } from "@stellar/stellar-sdk";
import { FORWARDER_WASM_HASH, instanceKey, open, unhex } from "@letterbox/sdk";
import { as, network, ready, server, testDollar } from "@/lib/server/cast";
import { allow, body, fail, reason } from "@/lib/server/http";

export const maxDuration = 120;

// Three periods of two minutes: a whole life, renewals and end included, in about five minutes.
const TIMELAPSE = { periods: 3, term: 24, overlap: 10, tail: 3, spareSpan: 16 };

export async function POST(request: Request) {
  if (!allow(request, "open", 6, 3_600_000)) return fail(429, "that is enough new addresses for one hour");
  const { destination, timelapse } = await body(request);
  if (typeof destination !== "string" || !StrKey.isValidContract(destination)) {
    return fail(400, "destination must be a contract address, the kind that starts with C");
  }
  // Answers as a stream of lines, one per step, so the page can show what is really happening.
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const say = (line: object) => controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
      try {
        say({ step: "waking the testnet accounts" });
        await ready();
        const exists = await server.getLedgerEntries(instanceKey(destination));
        if (exists.entries.length === 0) throw new Error("no contract lives at that address on testnet");
        const opened = await as("sponsor", (sponsor) =>
          open({
            server,
            network,
            sponsor,
            destination,
            assets: [testDollar(), Asset.native()],
            wasmHash: unhex(FORWARDER_WASM_HASH),
            onStep: (step) => say({ step }),
            ...(timelapse === true ? { shape: TIMELAPSE } : {}),
          }),
        );
        say({
          done: {
            deposit: opened.deposit,
            forwarder: opened.forwarder,
            deployHash: opened.deployHash,
            setupHash: opened.setupHash,
            setupLedger: opened.setupLedger,
            endLedger: opened.endLedger,
          },
        });
      } catch (e) {
        say({ error: reason(e) });
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } });
}
