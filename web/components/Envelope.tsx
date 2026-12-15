"use client";

import type { Landing, Report } from "@letterbox/sdk";
import { AnimatePresence, motion } from "motion/react";
import { Barcode } from "./Barcode";
import { Postmark } from "./Postmark";
import { Stamp } from "./Stamp";
import { type Clock, clockTime, dateOf, explorer, grouped, isFine, short, span, when } from "@/lib/format";
import { periodsOf } from "@/lib/periods";

interface Props {
  report: Report | null;
  clock: Clock;
  landings: Map<number, Landing>;
  /** True once this browser has run the checks itself. */
  mine: boolean;
  /** Shown instead of the short deposit address, for example a copy control. */
  via?: React.ReactNode;
}

const MONTH = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/**
 * The address as a piece of airmail: to the wallet, via the deposit account,
 * franked with one stamp per renewal period. Everything on it is read from
 * the verify report.
 */
export function Envelope({ report, clock, landings, mine, via }: Props) {
  const periods = report ? periodsOf(report) : [];
  const fine = report ? isFine(report.links) : false;
  const day = (date: Date) => when(date, fine).replace(" UTC", "");
  const passed = report ? report.checks.filter((c) => c.ok).length : 0;
  const total = report?.checks.length ?? 0;
  const keyless = report?.checks.find((c) => c.id === "keyless");
  const end = periods.at(-1)?.lapses ?? null;
  const cells = (report ? periods.length : 5) + 1;
  const columns = cells <= 3 ? cells : Math.ceil(cells / 2);

  return (
    <div className="envelope">
      <div className="envelope-inner">
        <div className={`envelope-label ${keyless && !keyless.ok ? "envelope-label-bad" : ""}`}>
          <strong>{keyless && !keyless.ok ? "NOT KEYLESS" : "KEYLESS"}</strong>
          <span>{keyless ? keyless.found.split(",")[0] : "key weight 0"}</span>
        </div>

        <div className="envelope-lines">
          <p className="envelope-line">
            <span className="envelope-tag">TO</span>
            <span className="envelope-hint">a passkey wallet</span>
            {report?.destination ? (
              <a className="envelope-address" href={explorer("contract", report.destination)} target="_blank" rel="noreferrer">
                {short(report.destination, 8, 4)}
              </a>
            ) : (
              <span className="envelope-address envelope-blank">C…</span>
            )}
          </p>
          <p className="envelope-line">
            <span className="envelope-tag">VIA</span>
            <span className="envelope-hint">what the exchange pays</span>
            {via ??
              (report ? (
                <a className="envelope-address" href={explorer("account", report.deposit)} target="_blank" rel="noreferrer">
                  {short(report.deposit, 8, 4)}
                </a>
              ) : (
                <span className="envelope-address envelope-blank">G…</span>
              ))}
          </p>
        </div>

        <div className="envelope-stamps" style={{ gridTemplateColumns: `repeat(${columns}, auto)` }}>
          {periods.map((period) => {
            const first = period.primaries[0]!;
            const landing = [...period.primaries, ...period.spares].map((l) => landings.get(l.index)).find(Boolean);
            const landed = landing ? new Date(landing.closedAt * 1000) : null;
            return (
              <div className="envelope-stamp" key={period.number}>
                <Stamp
                  hash={first.signer}
                  numeral={String(period.number)}
                  state={period.state}
                  lines={[span(period.lapses - period.opens).toUpperCase(), day(dateOf(period.opens, clock)).toUpperCase()]}
                  title={`Period ${period.number}: approvals from ledger ${period.opens} to ${period.lapses}, ${period.state}`}
                />
                <AnimatePresence>
                  {period.state === "used" ? (
                    <motion.div
                      className="envelope-postmark"
                      initial={{ opacity: 0, scale: 1.5, rotate: -30 }}
                      animate={{ opacity: 1, scale: 1, rotate: -14 }}
                      transition={{ type: "spring", stiffness: 420, damping: 32 }}
                    >
                      <Postmark
                        top="STELLAR TESTNET"
                        bottom={landing ? `LEDGER ${grouped(landing.ledger)}` : "LETTERBOX"}
                        lines={landed ? [`${landed.getUTCDate()} ${MONTH[landed.getUTCMonth()]}`, fine ? clockTime(landed).slice(0, 5) : String(landed.getUTCFullYear())] : ["USED", ""]}
                      />
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </div>
            );
          })}
          {report ? null : Array.from({ length: 5 }, (_, i) => <div className="envelope-stamp envelope-stamp-blank" key={i} />)}
          <div className="envelope-end">
            <strong>End of sheet</strong>
            <span>{end ? day(dateOf(end, clock)) : "date on chain"}</span>
            <span>Post after this is lost.</span>
          </div>
        </div>

        <div className="envelope-foot">
          <div className="envelope-barcode">
            {report?.destination ? <Barcode address={report.destination} /> : <div className="barcode barcode-blank" />}
            <span>the wallet address, in four-state postal code</span>
          </div>
          <div className="envelope-verdict">
            <AnimatePresence mode="wait">
              {report && mine ? (
                <motion.div
                  key={`${passed}/${total}`}
                  className={`rubber ${passed === total ? "" : "rubber-bad"}`}
                  initial={{ opacity: 0, scale: 1.35, rotate: -2 }}
                  animate={{ opacity: 1, scale: 1, rotate: -6 }}
                  transition={{ type: "spring", stiffness: 380, damping: 30 }}
                >
                  <strong>{passed === total ? "CHECKED ON CHAIN" : "FAILED ITS CHECKS"}</strong>
                  <span>
                    {passed} OF {total} · LEDGER {grouped(report.ledger)}
                  </span>
                </motion.div>
              ) : (
                <motion.div key="pending" className="rubber rubber-pending" exit={{ opacity: 0 }}>
                  <strong>CHECKING</strong>
                  <span>in your browser, against the public RPC</span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
}
