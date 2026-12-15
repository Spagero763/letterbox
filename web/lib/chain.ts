"use client";

import type { Landing, Report } from "@letterbox/sdk";
import { useCallback, useEffect, useRef, useState } from "react";

type Sdk = typeof import("@letterbox/sdk");
let loading: Promise<Sdk> | null = null;

/** The library is large, so the browser fetches it only when something needs the chain. */
export function loadSdk(): Promise<Sdk> {
  loading ??= import("@letterbox/sdk");
  return loading;
}

/** Runs verify in this browser, straight against the public RPC. */
export async function check(deposit: string): Promise<Report> {
  const sdk = await loadSdk();
  return sdk.verify(sdk.connect(sdk.TESTNET), sdk.TESTNET, { deposit });
}

export interface Live {
  report: Report | null;
  /** When the report was read, so ledgers can be turned into dates. */
  at: number;
  /** True once this browser has checked for itself, not just been told. */
  mine: boolean;
  error: string | null;
  refresh: () => Promise<Report | null>;
}

export function useReport(deposit: string | null, initial: Report | null = null, everyMs = 6_000): Live {
  const [state, setState] = useState({ report: initial, at: Date.now(), mine: false, error: null as string | null });
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (!deposit || busy.current) return null;
    busy.current = true;
    try {
      const report = await check(deposit);
      setState({ report, at: Date.now(), mine: true, error: null });
      return report;
    } catch (e) {
      setState((s) => ({ ...s, error: e instanceof Error ? e.message : String(e) }));
      return null;
    } finally {
      busy.current = false;
    }
  }, [deposit]);

  useEffect(() => {
    if (!deposit) return;
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, everyMs);
    return () => clearInterval(timer);
  }, [deposit, everyMs, refresh]);

  return { ...state, refresh };
}

export async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error ?? `request failed (${response.status})`);
  return data as T;
}

/** Real ledger and close time for each used link, fetched once per link. */
export function useLandings(report: Report | null): Map<number, Landing> {
  const [known, setKnown] = useState<Map<number, Landing>>(new Map());
  const used = report ? report.links.filter((l) => l.state === "used").map((l) => l.index).join(",") : "";
  const deposit = report?.deposit;
  useEffect(() => {
    if (!report || !used) return;
    let alive = true;
    void (async () => {
      const sdk = await loadSdk();
      const missing = report.links.filter((l) => l.state === "used" && !known.has(l.index));
      if (missing.length === 0) return;
      const found = await sdk.landings(sdk.connect(sdk.TESTNET), sdk.TESTNET, missing);
      if (alive && found.length) setKnown((prev) => new Map([...prev, ...found.map((f) => [f.index, f] as const)]));
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [used, deposit]);
  return known;
}

export interface OpenedAddress {
  deposit: string;
  forwarder: string;
  deployHash: string;
  setupHash: string;
  setupLedger: number;
  endLedger: number;
}

/** Asks the service to open an address and reports each step as the server reaches it. */
export async function openAddress(destination: string, timelapse: boolean, onStep: (step: string) => void): Promise<OpenedAddress> {
  const response = await fetch("/api/open", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ destination, timelapse }),
  });
  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error ?? `request failed (${response.status})`);
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  for (;;) {
    const { value, done } = await reader.read();
    pending += value ?? "";
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines.filter(Boolean)) {
      const message = JSON.parse(line) as { step?: string; done?: OpenedAddress; error?: string };
      if (message.step) onStep(message.step);
      if (message.error) throw new Error(message.error);
      if (message.done) return message.done;
    }
    if (done) throw new Error("the connection closed before the address was ready");
  }
}
