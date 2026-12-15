"use client";

import { HowItWorks } from "./HowItWorks";
import { Routes } from "./Routes";
import { Schedule } from "./Schedule";
import { useSpecimen } from "./Specimen";
import { dateOf, day, span } from "@/lib/format";

export function HowLive() {
  const { report, periods, clock } = useSpecimen();
  const windows = periods.map((p) => `valid from ${day(dateOf(p.opens, clock))}`);
  return <HowItWorks windows={windows.length ? windows : Array(5).fill("valid from a set ledger")} signers={report?.links.length ?? 0} />;
}

export function ScheduleLive() {
  const { report, clock } = useSpecimen();
  if (!report || report.links.length === 0) return <p className="schedule-empty">Reading the sheet from the chain…</p>;
  return <Schedule report={report} clock={clock} />;
}

export function RoutesLive() {
  const { report, periods, clock } = useSpecimen();
  const end = periods.at(-1)?.lapses;
  const start = periods[0]?.opens;
  const lifetime = report && end && start ? `${span(end - start)}, to ${day(dateOf(end, clock))}, for the one above` : "set when the address is made";
  return <Routes lifetime={lifetime} />;
}
