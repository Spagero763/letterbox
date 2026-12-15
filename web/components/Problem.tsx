"use client";

import { motion, useInView } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useSpecimen } from "./Specimen";
import { loadSdk } from "@/lib/chain";
import { short } from "@/lib/format";

interface Attempt {
  to: string;
  outcome: string;
  ok: boolean;
}

/**
 * Builds the payment an exchange would send, here in the reader's browser,
 * once to the wallet and once to the deposit address. The first cannot even
 * be constructed.
 */
async function attempt(destination: string): Promise<Attempt> {
  const { Asset, Operation } = await import("@stellar/stellar-sdk");
  await loadSdk();
  try {
    const op = Operation.payment({ destination, asset: Asset.native(), amount: "25" });
    return { to: destination, ok: true, outcome: `built, ${op.toXDR().length} bytes, ready to sign` };
  } catch (e) {
    return { to: destination, ok: false, outcome: e instanceof Error ? e.message : String(e) };
  }
}

export function Problem() {
  const { shown } = useSpecimen();
  const wallet = shown?.wallet ?? null;
  const deposit = shown?.deposit ?? null;
  const ref = useRef<HTMLDivElement>(null);
  const seen = useInView(ref, { once: true, margin: "-20% 0px" });
  const [results, setResults] = useState<Attempt[]>([]);

  useEffect(() => {
    if (!seen || !wallet || !deposit) return;
    let alive = true;
    void (async () => {
      const first = await attempt(wallet);
      if (!alive) return;
      setResults([first]);
      await new Promise((r) => setTimeout(r, 900));
      const second = await attempt(deposit);
      if (alive) setResults([first, second]);
    })();
    return () => {
      alive = false;
    };
  }, [seen, wallet, deposit]);

  const rows = [
    { label: "The wallet", kind: "a contract, signed for by a passkey", address: wallet, result: results[0] },
    { label: "The letterbox", kind: "a classic account, signed for by nobody", address: deposit, result: results[1] },
  ];

  return (
    <div className="tryit" ref={ref}>
      <p className="tryit-head mono">
        Operation.payment(&#123; destination, asset: XLM, amount: &quot;25&quot; &#125;)
        <span>run in your browser with the Stellar SDK</span>
      </p>
      {rows.map((row) => (
        <div className="tryit-row" key={row.label}>
          <div>
            <strong>{row.label}</strong>
            <span>{row.kind}</span>
          </div>
          <code>{row.address ? short(row.address, 10, 6) : "…"}</code>
          <div className="tryit-result">
            {row.result ? (
              <motion.p
                className={row.result.ok ? "tryit-ok" : "tryit-bad"}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.35 }}
              >
                <b>{row.result.ok ? "ACCEPTED" : "REFUSED"}</b>
                {row.result.outcome}
              </motion.p>
            ) : (
              <p className="tryit-wait">{seen && row.address ? "building…" : ""}</p>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
