"use client";

import { motion } from "motion/react";
import { useState } from "react";
import { post } from "@/lib/chain";
import { explorer, short } from "@/lib/format";

type Stage =
  | { at: "idle" }
  | { at: "paying" }
  | { at: "paid"; ledger: number; payHash: string }
  | { at: "arrived"; ledger: number; payHash: string; swept: number; sweepHash: string }
  | { at: "error"; message: string };

interface Props {
  exchange: string;
  deposit: string;
  wallet: string;
  /** Called after each step so the caller can re-read the chain. */
  onChange: () => void;
}

interface TendReply {
  actions: { kind: string; ok: boolean; hash?: string; ledger?: number }[];
}

const STOPS = { idle: 0, paying: 0.18, paid: 0.5, arrived: 1, error: 0 } as const;

/**
 * Sends a real payment down the route: the stand-in exchange pays the deposit
 * address, upkeep sweeps it, and the ledger numbers shown are the ones it
 * landed in.
 */
export function TestPost({ exchange, deposit, wallet, onChange }: Props) {
  const [stage, setStage] = useState<Stage>({ at: "idle" });
  const busy = stage.at === "paying" || stage.at === "paid";

  async function run() {
    setStage({ at: "paying" });
    try {
      const paid = await post<{ ok: boolean; hash: string; ledger: number }>("/api/pay", { deposit, asset: "XLM", amount: 1 });
      if (!paid.ok) throw new Error("the payment failed");
      setStage({ at: "paid", ledger: paid.ledger, payHash: paid.hash });
      onChange();
      const tended = await post<TendReply>("/api/tend", { deposit });
      const sweep = tended.actions.find((a) => a.kind === "sweep" && a.ok);
      if (!sweep?.hash || !sweep.ledger) throw new Error("upkeep ran but did not sweep");
      setStage({ at: "arrived", ledger: paid.ledger, payHash: paid.hash, swept: sweep.ledger, sweepHash: sweep.hash });
      onChange();
    } catch (e) {
      setStage({ at: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  return (
    <div className="testpost">
      <div className="testpost-route" aria-hidden="true">
        <span>Exchange</span>
        <i />
        <span>{short(deposit)}</span>
        <i />
        <span>{short(wallet)}</span>
        <motion.b
          className="testpost-letter"
          animate={{ left: `${STOPS[stage.at] * 100}%`, opacity: stage.at === "idle" || stage.at === "error" ? 0 : 1 }}
          transition={{ type: "spring", stiffness: 60, damping: 16 }}
        />
      </div>
      <div className="testpost-row">
        <button className="button button-small" onClick={run} disabled={busy}>
          {busy ? "On its way" : stage.at === "arrived" ? "Post another" : "Post 1 XLM through it"}
        </button>
        <p className="testpost-status" aria-live="polite">
          {stage.at === "idle" ? <>A real testnet payment from <a className="pill" href={explorer("account", exchange)} target="_blank" rel="noreferrer">{short(exchange)}</a>, a stand-in exchange.</> : null}
          {stage.at === "paying" ? "The exchange is paying the G address." : null}
          {stage.at === "paid" ? (
            <>
              Paid in <a href={explorer("tx", stage.payHash)} target="_blank" rel="noreferrer">ledger {stage.ledger}</a>. Upkeep is sweeping it to the wallet.
            </>
          ) : null}
          {stage.at === "arrived" ? (
            <>
              Paid in <a href={explorer("tx", stage.payHash)} target="_blank" rel="noreferrer">ledger {stage.ledger}</a>, in the wallet by{" "}
              <a href={explorer("tx", stage.sweepHash)} target="_blank" rel="noreferrer">ledger {stage.swept}</a>
              <strong className="testpost-count">{stage.swept - stage.ledger} ledgers</strong>
            </>
          ) : null}
          {stage.at === "error" ? `That did not go through: ${stage.message}` : null}
        </p>
      </div>
    </div>
  );
}
