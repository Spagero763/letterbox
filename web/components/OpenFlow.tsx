"use client";

import type { Report } from "@letterbox/sdk";
import { StrKey } from "@stellar/stellar-sdk";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Envelope } from "./Envelope";
import { check, openAddress, useLandings } from "@/lib/chain";
import { short } from "@/lib/format";
import { create, passkeysWork, restore, signIn } from "@/lib/wallet";

type Stage =
  | { at: "form" }
  | { at: "working"; steps: string[] }
  | { at: "done"; report: Report; readAt: number }
  | { at: "refused"; report: Report }
  | { at: "error"; message: string };

const LIVES = [
  {
    id: "standard",
    title: "Standard",
    line: "The longest life the network allows, a little over two years, renewed about every six months.",
  },
  {
    id: "timelapse",
    title: "Time-lapse",
    line: "Three periods of two minutes each. The address is born, renews and ends while you watch, in about five minutes.",
  },
] as const;

export function OpenFlow() {
  const [wallet, setWallet] = useState("");
  const [mine, setMine] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [walletBusy, setWalletBusy] = useState<"" | "create" | "signin">("");
  const [walletError, setWalletError] = useState<string | null>(null);
  const [life, setLife] = useState<"standard" | "timelapse">("standard");
  const [stage, setStage] = useState<Stage>({ at: "form" });
  const [passkeys, setPasskeys] = useState(true);

  useEffect(() => {
    setPasskeys(passkeysWork());
    void restore().then((found) => {
      if (!found) return;
      setMine(found);
      setWallet((current) => current || found);
    });
  }, []);

  async function withPasskey(kind: "create" | "signin") {
    setWalletBusy(kind);
    setWalletError(null);
    try {
      const found = kind === "create" ? await create(name.trim() || "My wallet") : await signIn();
      if (found) {
        setMine(found);
        setWallet(found);
      } else setWalletError("No wallet was found for that passkey.");
    } catch (e) {
      setWalletError(e instanceof Error ? e.message : String(e));
    } finally {
      setWalletBusy("");
    }
  }

  const valid = StrKey.isValidContract(wallet.trim());

  async function run() {
    const steps: string[] = [];
    const say = (step: string) => {
      steps.push(step);
      setStage({ at: "working", steps: [...steps] });
    };
    say("asking for a new address");
    try {
      const opened = await openAddress(wallet.trim(), life === "timelapse", say);
      say("checking it from this browser, against the public RPC");
      const report = await check(opened.deposit);
      if (report.status === "broken" || report.destination !== wallet.trim()) setStage({ at: "refused", report });
      else setStage({ at: "done", report, readAt: Date.now() });
    } catch (e) {
      setStage({ at: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  if (stage.at === "done") return <Opened report={stage.report} readAt={stage.readAt} />;

  return (
    <div className="open">
      <div className="open-form">
        <fieldset disabled={stage.at === "working"}>
          <legend>
            <span className="mono">1</span> Where should deposits end up?
          </legend>
          {mine ? (
            <p className="open-mine">
              This browser has a passkey wallet: <code className="mono">{short(mine, 6, 6)}</code>
              {wallet.trim() === mine ? null : (
                <button className="textlink" onClick={() => setWallet(mine)}>
                  Use it
                </button>
              )}
            </p>
          ) : passkeys ? (
            <div className="open-passkey">
              <div className="field">
                <label htmlFor="wallet-name">A name for the passkey</label>
                <input id="wallet-name" placeholder="My wallet" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
              </div>
              <button className="button" onClick={() => void withPasskey("create")} disabled={walletBusy !== ""}>
                {walletBusy === "create" ? "Making the wallet…" : "Make a passkey wallet"}
              </button>
              <button className="textlink" onClick={() => void withPasskey("signin")} disabled={walletBusy !== ""}>
                {walletBusy === "signin" ? "Waiting for the passkey…" : "I made one here before"}
              </button>
            </div>
          ) : (
            <p className="open-mine">This browser has no passkey support, so paste a wallet address instead.</p>
          )}
          {walletError ? <p className="declaration-error">{walletError}</p> : null}
          <div className="field">
            <label htmlFor="wallet-address">{mine || passkeys ? "Or paste any contract wallet address" : "Contract wallet address"}</label>
            <input
              id="wallet-address"
              className="mono"
              placeholder="C…"
              value={wallet}
              onChange={(e) => setWallet(e.target.value)}
              spellCheck={false}
              autoComplete="off"
            />
            {wallet.trim() && !valid ? <p className="declaration-error">A wallet address starts with C and is 56 characters long.</p> : null}
          </div>
        </fieldset>

        <fieldset disabled={stage.at === "working"}>
          <legend>
            <span className="mono">2</span> How long should it live?
          </legend>
          <div className="open-lives">
            {LIVES.map((option) => (
              <label key={option.id} className={`open-life ${life === option.id ? "open-life-on" : ""}`}>
                <input type="radio" name="life" checked={life === option.id} onChange={() => setLife(option.id)} />
                <strong>{option.title}</strong>
                <span>{option.line}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset disabled={stage.at === "working"}>
          <legend>
            <span className="mono">3</span> Open it
          </legend>
          <p className="open-note">
            It will accept test lumens and a test dollar. The key made for the account signs one transaction, the one that takes away
            its own power, and is never stored.
          </p>
          <button className="button" onClick={() => void run()} disabled={!valid}>
            {stage.at === "working" ? "Opening…" : "Open my letterbox"}
          </button>
        </fieldset>
      </div>

      <aside className="open-side" aria-live="polite">
        {stage.at === "form" ? (
          <div className="open-plan">
            <h3>What happens when you press the button</h3>
            <ol>
              <li>Each asset&apos;s approval is priced on the network, so every instruction carries limits that fit.</li>
              <li>The forwarder is deployed with your wallet as its only destination and a record of every instruction stored inside it.</li>
              <li>One transaction creates the account, installs the instruction hashes as signers and sets the key&apos;s weight to zero.</li>
              <li>Your browser reads all of that back from a public node. The address is shown only if it passes.</li>
            </ol>
          </div>
        ) : null}
        {stage.at === "working" ? (
          <ol className="open-steps">
            <AnimatePresence initial={false}>
              {stage.steps.map((step, i) => (
                <motion.li
                  key={step}
                  className={i === stage.steps.length - 1 ? "open-step-now" : ""}
                  initial={{ opacity: 0, x: -14 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.3 }}
                >
                  {step}
                </motion.li>
              ))}
            </AnimatePresence>
          </ol>
        ) : null}
        {stage.at === "error" ? (
          <div className="open-plan">
            <h3>It did not open</h3>
            <p className="declaration-error">{stage.message}</p>
            <button className="textlink" onClick={() => setStage({ at: "form" })}>
              Try again
            </button>
          </div>
        ) : null}
        {stage.at === "refused" ? (
          <div className="open-plan">
            <h3>The address failed its checks, so it is not shown</h3>
            <ul>
              {stage.report.checks
                .filter((c) => !c.ok)
                .map((c) => (
                  <li key={c.id}>
                    {c.claim} <span className="mono">{c.found}</span>
                  </li>
                ))}
            </ul>
            <button className="textlink" onClick={() => setStage({ at: "form" })}>
              Start over
            </button>
          </div>
        ) : null}
      </aside>
    </div>
  );
}

function Opened({ report, readAt }: { report: Report; readAt: number }) {
  const landings = useLandings(report);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, []);
  return (
    <div className="opened">
      <motion.div
        className="opened-envelope"
        initial={{ opacity: 0, y: 40, rotate: 0 }}
        animate={{ opacity: 1, y: 0, rotate: -1.5 }}
        transition={{ type: "spring", stiffness: 120, damping: 16 }}
      >
        <Envelope report={report} clock={{ ledger: report.ledger, at: readAt }} landings={landings} mine />
      </motion.div>
      <div className="opened-next">
        <h2>
          It passed. <em>This one is yours.</em>
        </h2>
        <p>
          Your browser read the account, the forwarder and all {report.links.length} instructions from a public node. All{" "}
          {report.checks.length} checks hold.
        </p>
        <Link className="button" href={`/a/${report.deposit}`}>
          Go to my address
        </Link>
      </div>
    </div>
  );
}
