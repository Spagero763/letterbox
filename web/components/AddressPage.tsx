"use client";

import type { Report } from "@letterbox/sdk";
import { StrKey } from "@stellar/stellar-sdk";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Envelope } from "./Envelope";
import { Schedule } from "./Schedule";
import { type Movement, useActivity, useBalances } from "@/lib/activity";
import { loadSdk, post, useLandings, useReport } from "@/lib/chain";
import { amount, assetLabel, clockTime, dateOf, explorer, grouped, isFine, short, span, when } from "@/lib/format";
import { restore, sendFrom, signIn } from "@/lib/wallet";

const HEADLINE: Record<Report["status"], [string, string]> = {
  ready: ["Ready.", "Deposits move to the wallet as upkeep runs."],
  unarmed: ["Open.", "Its first instruction has not been posted yet."],
  final: ["In its last period.", "Stop paying this address."],
  ended: ["Ended.", "Nothing sent here can move any more."],
  broken: ["Not a letterbox.", "This address fails its checks. Do not pay it."],
};

interface TendReply {
  status: Report["status"];
  actions: { kind: string; ok: boolean; index?: number; amount?: string; reason?: string }[];
}

export function AddressPage({ deposit }: { deposit: string }) {
  const live = useReport(deposit, null, 4_000);
  const report = live.report;
  const landings = useLandings(report);
  const movements = useActivity(report);
  const balances = useBalances(report);
  const clock = { ledger: report?.ledger ?? 0, at: live.at };
  const [copied, setCopied] = useState(false);
  const [paused, setPaused] = useState(false);
  const [tending, setTending] = useState(false);
  const [upkeepError, setUpkeepError] = useState<string | null>(null);
  const inFlight = useRef(false);

  // Upkeep: whenever an instruction is due or a deposit is waiting, ask the keeper for one pass.
  useEffect(() => {
    if (!report || paused || inFlight.current || report.status === "broken" || report.status === "ended") return;
    let alive = true;
    void (async () => {
      const sdk = await loadSdk();
      const needed = sdk.due(report).length > 0 || report.assets.some((a) => a.waiting > 0n && a.armedUntil !== null);
      if (!needed || !alive || inFlight.current) return;
      inFlight.current = true;
      setTending(true);
      try {
        const reply = await post<TendReply>("/api/tend", { deposit });
        const failed = reply.actions.find((a) => !a.ok);
        setUpkeepError(failed ? (failed.reason ?? `${failed.kind} did not go through`) : null);
      } catch (e) {
        setUpkeepError(e instanceof Error ? e.message : String(e));
      } finally {
        inFlight.current = false;
        setTending(false);
        void live.refresh();
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report?.ledger, paused]);

  if (!report) {
    return (
      <header className="page-head">
        <p className="eyebrow">Deposit address</p>
        <h1>{live.error ? "The chain did not answer." : "Reading the chain…"}</h1>
        <p className="lede">{live.error ?? "Your browser is fetching this account from a public node and checking it."}</p>
      </header>
    );
  }

  const missing = report.checks[0] && !report.checks[0].ok;
  if (missing || (report.status === "broken" && report.links.length === 0)) {
    return (
      <header className="page-head">
        <p className="eyebrow">Deposit address</p>
        <h1>No letterbox lives here.</h1>
        <p className="lede">
          <code className="mono">{short(deposit, 6, 6)}</code> {missing ? "is not an account on testnet." : "is an account, but not one this code recognises."}
        </p>
        <Link className="button" href="/open">
          Open one
        </Link>
      </header>
    );
  }

  const fine = isFine(report.links);
  const [headline, sub] = HEADLINE[report.status];
  const waiting = report.assets.filter((a) => a.waiting > 0n);

  return (
    <>
      <header className="page-head">
        <p className="eyebrow">Deposit address · testnet</p>
        <h1>
          {headline} <em>{sub}</em>
        </h1>
        <div className="address-copy">
          <code className="mono">{short(deposit, 10, 10)}</code>
          <button
            className="button button-small"
            onClick={() => {
              void navigator.clipboard.writeText(deposit).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1_600);
              });
            }}
          >
            {copied ? "Copied" : "Copy the full address"}
          </button>
          <a className="pill" href={explorer("account", deposit)} target="_blank" rel="noreferrer">
            explorer
          </a>
          {report.endLedger ? (
            <span className="address-end">
              Covered until {when(dateOf(report.endLedger, clock), fine)}, {span(Math.max(0, report.endLedger - report.ledger))} from now
            </span>
          ) : null}
        </div>
      </header>

      <div className="address">
        <div className="address-envelope">
          <Envelope report={report} clock={clock} landings={landings} mine={live.mine} />
          <div className="upkeep">
            <p>
              <strong>Upkeep {paused ? "is paused" : tending ? "is running a pass" : "is on"}.</strong>{" "}
              {paused
                ? "Deposits will wait in the account and renewals will go unposted."
                : "While this page is open, this site's keeper posts due instructions and sweeps deposits. Anyone can do the same with npm run keeper."}
            </p>
            <button className="textlink" onClick={() => setPaused((p) => !p)}>
              {paused ? "Turn it back on" : "Pause it and watch a deposit wait"}
            </button>
            {waiting.length ? (
              <p className="upkeep-waiting mono">
                waiting in the account: {waiting.map((a) => `${amount(a.waiting)} ${assetLabel(a.name)}`).join(", ")}
              </p>
            ) : null}
            {upkeepError ? <p className="declaration-error">{upkeepError}</p> : null}
          </div>
        </div>

        <div className="address-panels">
          <Exchange deposit={deposit} disabled={report.status === "broken"} ended={report.status === "ended"} onPaid={() => void live.refresh()} />
          <Wallet report={report} balances={balances} onSent={() => void live.refresh()} />
        </div>
      </div>

      <section className="activity">
        <h2>What the ledger recorded</h2>
        <Activity report={report} movements={movements} landings={[...landings.values()]} />
      </section>

      <section className="address-sheet">
        <h2>Its sheet</h2>
        <Schedule key={report.deposit} report={report} clock={clock} />
      </section>
    </>
  );
}

function Exchange({ deposit, disabled, ended, onPaid }: { deposit: string; disabled: boolean; ended: boolean; onPaid: () => void }) {
  const [asset, setAsset] = useState<"XLM" | "USD">("USD");
  const [units, setUnits] = useState("25");
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<{ hash: string; ledger: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function withdraw(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const paid = await post<{ ok: boolean; hash: string; ledger: number }>("/api/pay", { deposit, asset, amount: units });
      if (!paid.ok) throw new Error("the payment was included but failed");
      setLast(paid);
      onPaid();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel" onSubmit={withdraw}>
      <p className="panel-kind mono">Stand-in exchange</p>
      <h3>Withdraw to this address</h3>
      <p>
        A plain account plays the exchange. It holds lumens and test dollars and sends one ordinary payment, the only kind an exchange
        sends. It knows nothing about Letterbox.
      </p>
      {ended ? (
        <p className="panel-warning">
          This address has ended. The exchange will still pay it, and that payment will stay in the account for good. With test money
          you can try it and watch.
        </p>
      ) : null}
      <div className="panel-row">
        <div className="segment" role="radiogroup" aria-label="Asset">
          {(["USD", "XLM"] as const).map((code) => (
            <button type="button" key={code} role="radio" aria-checked={asset === code} className={asset === code ? "segment-on" : ""} onClick={() => setAsset(code)}>
              {code}
            </button>
          ))}
        </div>
        <div className="field">
          <label htmlFor="withdraw-amount">Amount</label>
          <input id="withdraw-amount" className="mono" inputMode="decimal" value={units} onChange={(e) => setUnits(e.target.value)} />
        </div>
      </div>
      <button className="button" disabled={busy || disabled || !(Number(units) > 0)}>
        {busy ? "Paying…" : `Withdraw ${units || "0"} ${asset}`}
      </button>
      {last ? (
        <p className="panel-done">
          Paid in ledger {grouped(last.ledger)}{" "}
          <a className="pill" href={explorer("tx", last.hash)} target="_blank" rel="noreferrer">
            {short(last.hash, 6, 4)}
          </a>
        </p>
      ) : null}
      {error ? <p className="declaration-error">{error}</p> : null}
    </form>
  );
}

function Wallet({ report, balances, onSent }: { report: Report; balances: Map<string, bigint>; onSent: () => void }) {
  const [mine, setMine] = useState<string | null>(null);
  const [to, setTo] = useState("");
  const [asset, setAsset] = useState(report.assets[0]?.contract ?? "");
  const [units, setUnits] = useState("10");
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void restore().then(setMine);
  }, []);

  const owned = mine !== null && mine === report.destination;
  const validTo = StrKey.isValidEd25519PublicKey(to.trim()) || StrKey.isValidContract(to.trim());

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const sent = await sendFrom(asset, to.trim(), Number(units));
      setLast(sent.hash);
      onSent();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel">
      <p className="panel-kind mono">The wallet</p>
      <h3>
        In{" "}
        <a className="pill" href={explorer("contract", report.destination ?? "")} target="_blank" rel="noreferrer">
          {short(report.destination ?? "", 6, 4)}
        </a>
      </h3>
      <dl className="balances">
        {report.assets.map((a) => (
          <div key={a.contract}>
            <dt>{assetLabel(a.name)}</dt>
            <dd className="mono">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={String(balances.get(a.contract) ?? 0n)}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -12 }}
                  transition={{ duration: 0.25 }}
                >
                  {amount(balances.get(a.contract) ?? 0n)}
                </motion.span>
              </AnimatePresence>
            </dd>
          </div>
        ))}
      </dl>
      {owned ? (
        <form onSubmit={send} className="panel-send">
          <div className="field">
            <label htmlFor="send-to">Send to</label>
            <input id="send-to" className="mono" placeholder="G… or C…" value={to} onChange={(e) => setTo(e.target.value)} spellCheck={false} autoComplete="off" />
          </div>
          <div className="panel-row">
            <div className="segment" role="radiogroup" aria-label="Asset">
              {report.assets.map((a) => (
                <button type="button" key={a.contract} role="radio" aria-checked={asset === a.contract} className={asset === a.contract ? "segment-on" : ""} onClick={() => setAsset(a.contract)}>
                  {assetLabel(a.name)}
                </button>
              ))}
            </div>
            <div className="field">
              <label htmlFor="send-amount">Amount</label>
              <input id="send-amount" className="mono" inputMode="decimal" value={units} onChange={(e) => setUnits(e.target.value)} />
            </div>
          </div>
          <button className="button" disabled={busy || !validTo || !(Number(units) > 0)}>
            {busy ? "Waiting for the passkey…" : "Send with my passkey"}
          </button>
          {last ? (
            <p className="panel-done">
              Sent{" "}
              <a className="pill" href={explorer("tx", last)} target="_blank" rel="noreferrer">
                {short(last, 6, 4)}
              </a>
            </p>
          ) : null}
          {error ? <p className="declaration-error">{error}</p> : null}
        </form>
      ) : (
        <p className="panel-note">
          Only this wallet&apos;s passkey can spend from it.{" "}
          <button
            className="textlink"
            onClick={() =>
              void signIn()
                .then(setMine)
                .catch(() => {})
            }
          >
            It is mine, sign in
          </button>
        </p>
      )}
    </div>
  );
}

interface Row {
  id: string;
  ledger: number;
  closedAt: number;
  text: string;
  hash: string;
  tone: "in" | "out" | "link";
}

function Activity({ report, movements, landings }: { report: Report; movements: Movement[]; landings: { index: number; ledger: number; closedAt: number; ok: boolean }[] }) {
  const rows = useMemo(() => {
    const name = new Map(report.assets.map((a) => [a.contract, assetLabel(a.name)]));
    const moved = movements.map((m): Row => {
      const sum = `${amount(m.amount)} ${name.get(m.asset) ?? ""}`;
      return {
        id: m.id,
        ledger: m.ledger,
        closedAt: m.closedAt,
        hash: m.hash,
        tone: m.way,
        text: m.way === "in" ? `${sum} paid in by ${short(m.other)}` : `${sum} forwarded to the wallet`,
      };
    });
    const posted = landings.map((l): Row => {
      const link = report.links[l.index]!;
      return {
        id: `link${l.index}`,
        ledger: l.ledger,
        closedAt: l.closedAt * 1000,
        hash: link.signer,
        tone: "link",
        text: `Instruction ${l.index + 1} ${l.ok ? "posted" : "posted and failed"}: ${name.get(link.asset)} approved until ledger ${grouped(link.liveUntil)}`,
      };
    });
    return [...moved, ...posted].sort((a, b) => b.ledger - a.ledger || (a.tone === "link" ? 1 : -1));
  }, [report, movements, landings]);

  if (rows.length === 0) return <p className="activity-empty">Nothing yet. Withdraw to the address and the payment shows up here when its ledger closes.</p>;
  return (
    <ol className="activity-list">
      <AnimatePresence initial={false}>
        {rows.map((row) => (
          <motion.li
            key={row.id}
            layout
            className={`activity-${row.tone}`}
            initial={{ opacity: 0, y: -18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 260, damping: 24 }}
          >
            <span className="mono">{clockTime(new Date(row.closedAt))}</span>
            <span className="mono">ledger {grouped(row.ledger)}</span>
            <strong>{row.text}</strong>
            <a className="pill" href={explorer("tx", row.hash)} target="_blank" rel="noreferrer">
              {short(row.hash, 6, 4)}
            </a>
          </motion.li>
        ))}
      </AnimatePresence>
    </ol>
  );
}
