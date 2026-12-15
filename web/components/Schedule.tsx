"use client";

import type { Report } from "@letterbox/sdk";
import { animate, useInView, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Stamp, type StampState } from "./Stamp";
import { loadSdk } from "@/lib/chain";
import { type Clock, assetLabel, dateOf, isFine, span, when } from "@/lib/format";
import { periodsOf } from "@/lib/periods";
import { coverage, momentAt, originOf, simulate } from "@/lib/simulate";

type Sdk = typeof import("@letterbox/sdk");

const SHOWN: Record<string, StampState> = { used: "used", open: "open", waiting: "waiting", passed: "lost", missed: "lost" };

/**
 * The full sheet of links for one address, with a slider through its life.
 * Tearing a stamp off makes that link fail, and the sheet replays with the
 * same code the keeper runs.
 */
export function Schedule({ report, clock }: { report: Report; clock: Clock }) {
  const [sdk, setSdk] = useState<Sdk | null>(null);
  const [torn, setTorn] = useState<ReadonlySet<number>>(new Set());
  const links = report.links;
  const fine = isFine(links);
  const day = (date: Date) => when(date, fine).replace(" UTC", "");
  const periods = useMemo(() => periodsOf(report), [report]);
  const start = Math.min(...links.map((l) => l.minLedger));
  const end = Math.max(...links.map((l) => l.liveUntil));
  // The slider runs from today to a little past the end. Today is pinned when the sheet first loads.
  const [today, setToday] = useState(Math.max(report.ledger, start));
  const tailEnd = Math.max(end, today) + Math.round((end - start) * 0.06);
  const [at, setAt] = useState(today);
  const origin = useMemo(() => originOf(report, today), [report, today]);

  useEffect(() => {
    void loadSdk().then(setSdk);
  }, []);

  // When the chain really moves on (an instruction lands, the status changes), start again from the new today.
  const real = `${report.position}:${report.status}`;
  const pinned = useRef(real);
  useEffect(() => {
    if (pinned.current === real) return;
    pinned.current = real;
    const now = Math.max(report.ledger, start);
    setToday(now);
    setAt((was) => Math.max(was, now));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [real]);

  // The first time the sheet scrolls into view, run through its whole life once and come back to today.
  const ref = useRef<HTMLDivElement>(null);
  const seen = useInView(ref, { once: true, margin: "-30% 0px" });
  const still = useReducedMotion();
  const touched = useRef(false);
  useEffect(() => {
    if (!seen || !sdk || still) return;
    const controls = animate(today, tailEnd, {
      duration: 4.2,
      delay: 0.3,
      ease: "easeInOut",
      repeat: 1,
      repeatType: "reverse",
      onUpdate: (v) => {
        if (touched.current) controls.stop();
        else setAt(Math.round(v));
      },
    });
    return () => controls.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seen, sdk, still]);

  const step = Math.max(1, Math.round((end - start) / 1500));
  const landings = useMemo(() => (sdk ? simulate(sdk, links, torn, step, origin) : []), [sdk, links, torn, step, origin]);
  const moment = useMemo(() => (sdk ? momentAt(sdk, links, landings, at, origin) : null), [sdk, links, landings, at, origin]);

  const assets = report.assets.map((a) => ({ contract: a.contract, label: assetLabel(a.name) }));
  const rows = assets.flatMap((asset) => [
    { asset, spare: false },
    ...(periods.some((p) => p.spares.length) ? [{ asset, spare: true }] : []),
  ]);
  rows.sort((a, b) => Number(a.spare) - Number(b.spare));
  const x = (ledger: number) => ((Math.min(Math.max(ledger, today), tailEnd) - today) / (tailEnd - today)) * 100;
  const toggle = (index: number) =>
    setTorn((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  return (
    <div className="schedule" ref={ref}>
      <div className="schedule-sheet" style={{ gridTemplateColumns: `auto repeat(${periods.length}, minmax(0, 1fr))` }}>
        <span />
        {periods.map((p) => (
          <p className="schedule-col mono" key={p.number}>
            {day(dateOf(p.opens, clock))}
          </p>
        ))}
        {rows.map((row) => (
          <div className="schedule-row" key={`${row.asset.contract}${row.spare}`} style={{ display: "contents" }}>
            <p className="schedule-rowlabel">
              <strong>{row.asset.label}</strong>
              <span>{row.spare ? "spare" : "first try"}</span>
            </p>
            {periods.map((p) => {
              const link = (row.spare ? p.spares : p.primaries).find((l) => l.asset === row.asset.contract);
              if (!link) return <span key={p.number} />;
              const landed = landings.find((l) => l.index === link.index && l.ledger <= at);
              const state: StampState = landed && !landed.ok ? "lost" : SHOWN[moment?.states[link.index] ?? "waiting"]!;
              const isTorn = torn.has(link.index);
              const settled = link.index < origin.position;
              return (
                <button
                  key={p.number}
                  className={`schedule-stamp ${isTorn ? "schedule-torn" : ""}`}
                  onClick={() => {
                    touched.current = true;
                    toggle(link.index);
                  }}
                  disabled={settled}
                  aria-pressed={isTorn}
                  title={settled ? "Already on the ledger" : isTorn ? "Put this stamp back" : "Tear this stamp off: make this link fail"}
                >
                  <Stamp
                    hash={link.signer}
                    numeral={String(link.index + 1)}
                    caption={row.spare ? "SPARE" : row.asset.label}
                    state={state}
                    lines={[`OPENS ${day(dateOf(link.minLedger, clock)).toUpperCase()}`, `FOR ${span(link.maxLedger - link.minLedger).toUpperCase()}`]}
                  />
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <div className="schedule-side">
        <p className="schedule-date">{day(dateOf(at, clock))}</p>
        <p className="schedule-ledger mono">ledger {at.toLocaleString("en-US")}</p>

        <div className="schedule-track">
          {assets.map((asset) => (
            <div className="schedule-bar" key={asset.contract}>
              <span className="mono">{asset.label}</span>
              <svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
                <rect className="bar-wait" x="0" y="0" width={x(end)} height="10" />
                <rect className="bar-lost" x={x(end)} y="0" width={100 - x(end)} height="10" />
                {coverage(links, landings, asset.contract, origin).map(([from, to]) => (
                  <rect className="bar-armed" key={from} x={x(from)} y="0" width={Math.max(0.3, x(to) - x(from))} height="10" />
                ))}
              </svg>
            </div>
          ))}
          <i className="schedule-now" style={{ left: `${x(at)}%` }} />
          <input
            className="schedule-range"
            type="range"
            min={today}
            max={tailEnd}
            step={step}
            value={at}
            onPointerDown={() => (touched.current = true)}
            onKeyDown={() => (touched.current = true)}
            onChange={(e) => setAt(Number(e.target.value))}
            aria-label="Move through the life of the address"
            aria-valuetext={day(dateOf(at, clock))}
          />
        </div>
        <div className="schedule-key">
          <span><i className="key-armed" />a sweep works</span>
          <span><i className="key-wait" />deposits wait</span>
          <span><i className="key-lost" />deposits are lost</span>
        </div>

        <div className="schedule-fate">
          <h3>A deposit made on this day</h3>
          {assets.map((asset) => {
            const armed = moment?.armed.get(asset.contract) ?? null;
            const next = moment?.next.get(asset.contract) ?? null;
            return (
              <p key={asset.contract}>
                <strong>{asset.label}</strong>
                {armed
                  ? ` moves to the wallet on the next upkeep pass. The approval runs to ${day(dateOf(armed, clock))}.`
                  : next && next.ledger - at <= 1
                    ? ` moves to the wallet on the next upkeep pass, which posts stamp ${next.index + 1} first.`
                    : next
                      ? ` waits in the account for ${span(next.ledger - at)}, until stamp ${next.index + 1} lands on ${day(dateOf(next.ledger, clock))}. Then it moves.`
                      : " is lost. No instruction is left that could ever move it."}
              </p>
            );
          })}
        </div>

        <p className="schedule-hint">
          {torn.size === 0
            ? "Click any stamp to tear it off and see what a failed link costs."
            : `${torn.size} torn off. `}
          {torn.size > 0 ? (
            <button className="textlink" onClick={() => setTorn(new Set())}>
              Put them back
            </button>
          ) : null}
        </p>
      </div>
    </div>
  );
}
