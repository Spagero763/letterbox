"use client";

import type { Report } from "@letterbox/sdk";
import { StrKey } from "@stellar/stellar-sdk";
import { motion } from "motion/react";
import Link from "next/link";
import { useState } from "react";
import { useSpecimen } from "./Specimen";
import { check } from "@/lib/chain";
import { grouped, short } from "@/lib/format";

const VERDICT: Record<Report["status"], string> = {
  ready: "Safe to pay. Deposits move on the next upkeep pass.",
  unarmed: "Safe to pay. The first instruction has not been posted yet, so a deposit waits until someone posts it.",
  final: "In its last period. Stop handing this address out.",
  ended: "Ended. Nothing can move a deposit from it any more.",
  broken: "A check failed. Do not pay this address.",
};

/**
 * The eight checks as a customs declaration. The boxes are ticked by this
 * browser reading ledger entries, not by anything the site says.
 */
export function Declaration() {
  const specimen = useSpecimen();
  const [typed, setTyped] = useState("");
  const [other, setOther] = useState<{ report: Report; run: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const report = other?.report ?? specimen.report;
  const mine = other ? true : specimen.live.mine;
  const run = other?.run ?? 0;

  async function lookUp(e: React.FormEvent) {
    e.preventDefault();
    const deposit = typed.trim();
    if (!StrKey.isValidEd25519PublicKey(deposit)) {
      setError("That is not a G address.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setOther({ report: await check(deposit), run: Date.now() });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const passed = report?.checks.filter((c) => c.ok).length ?? 0;

  return (
    <div className="declaration">
      <div className="declaration-form">
        <header>
          <div>
            <p className="declaration-kind mono">DECLARATION</p>
            <h3>May be opened by anyone</h3>
          </div>
          <p className="declaration-ref mono">
            {report ? short(report.deposit, 6, 6) : "G…"}
            <span>{report ? `read at ledger ${grouped(report.ledger)}` : "reading the chain"}</span>
          </p>
        </header>
        <ol key={`${report?.deposit}${run}${mine}`}>
          {(report?.checks ?? []).map((item, i) => (
            <li key={item.id} className={item.ok ? "" : "declaration-failed"}>
              <span className="declaration-box" aria-hidden="true">
                {mine ? (
                  <svg viewBox="0 0 24 24">
                    <motion.path
                      d={item.ok ? "M4 13 l5 6 L21 4" : "M5 5 L19 19 M19 5 L5 19"}
                      initial={{ pathLength: 0 }}
                      animate={{ pathLength: 1 }}
                      transition={{ delay: 0.25 + i * 0.16, duration: 0.28, ease: "easeOut" }}
                    />
                  </svg>
                ) : null}
              </span>
              <p>
                {item.claim}
                <span className="mono">{item.found}</span>
              </p>
            </li>
          ))}
          {report ? null : <li className="declaration-wait">Waiting for the first reading.</li>}
        </ol>
        <footer>
          <p>
            <strong>{report ? `${passed} of ${report.checks.length}` : "0 of 8"}</strong>
            {mine ? " confirmed by this browser against the public RPC." : " reported by the server. Your browser is checking for itself."}
          </p>
          {report ? <p className="declaration-verdict">{VERDICT[report.status]}</p> : null}
          {other ? (
            <p>
              <Link className="textlink" href={`/a/${other.report.deposit}`}>
                Open this address
              </Link>
              <button className="textlink declaration-back" onClick={() => setOther(null)}>
                Back to the address on this page
              </button>
            </p>
          ) : null}
        </footer>
      </div>

      <div className="declaration-side">
        <h3>Check an address before you pay it</h3>
        <p>
          Paste any letterbox address. Your browser fetches the account, the forwarder and every stored instruction from a public RPC
          node, rebuilds each transaction and compares hashes. The site is not asked.
        </p>
        <form onSubmit={lookUp}>
          <label htmlFor="any-address" className="mono">
            Deposit address
          </label>
          <input
            id="any-address"
            className="mono"
            placeholder="G…"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            spellCheck={false}
            autoComplete="off"
          />
          <button className="button" disabled={busy || !typed.trim()}>
            {busy ? "Reading the chain…" : "Check it"}
          </button>
          {error ? <p className="declaration-error">{error}</p> : null}
        </form>
        <p className="declaration-cli">
          The same check from a terminal:
          <code className="mono">npm run verify -- G…</code>
        </p>
      </div>
    </div>
  );
}
