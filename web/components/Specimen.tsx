"use client";

import type { Landing, Report } from "@letterbox/sdk";
import { type ReactNode, createContext, useContext, useEffect, useMemo, useState } from "react";
import { type Live, useLandings, useReport } from "@/lib/chain";
import type { Clock } from "@/lib/format";
import { type Period, periodsOf } from "@/lib/periods";
import { type Snapshot, unpack } from "@/lib/snapshot";

export interface Shown {
  deposit: string;
  wallet: string;
  exchange: string;
  snapshot: Snapshot | null;
}

interface Value {
  shown: Shown | null;
  live: Live;
  report: Report | null;
  landings: Map<number, Landing>;
  clock: Clock;
  periods: Period[];
}

const Context = createContext<Value | null>(null);

/** The standing address every section of the home page reads from, kept fresh by this browser's own checks. */
export function SpecimenProvider({ shown, children }: { shown: Shown | null; children: ReactNode }) {
  const [current, setCurrent] = useState(shown);
  // On a cold start the address is still being opened. Ask until it exists.
  useEffect(() => {
    if (current) return;
    let alive = true;
    const ask = async () => {
      try {
        const config = await (await fetch("/api/config")).json();
        if (alive && config.specimen) {
          setCurrent({ ...config.specimen, exchange: config.exchange, snapshot: null });
          return;
        }
      } catch {}
      if (alive) setTimeout(ask, 4_000);
    };
    void ask();
    return () => {
      alive = false;
    };
  }, [current]);

  const initial = useMemo(() => (current?.snapshot ? unpack(current.snapshot) : null), [current?.snapshot]);
  const live = useReport(current?.deposit ?? null, initial);
  const landings = useLandings(live.report);
  const value = useMemo<Value>(
    () => ({
      shown: current,
      live,
      report: live.report,
      landings,
      clock: { ledger: live.report?.ledger ?? 0, at: live.at },
      periods: live.report ? periodsOf(live.report) : [],
    }),
    [current, live, landings],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useSpecimen(): Value {
  const value = useContext(Context);
  if (!value) throw new Error("useSpecimen outside SpecimenProvider");
  return value;
}
