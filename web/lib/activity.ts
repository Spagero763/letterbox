"use client";

import type { Report } from "@letterbox/sdk";
import { useEffect, useRef, useState } from "react";
import { loadSdk } from "./chain";

export interface Movement {
  id: string;
  /** `in`: someone paid the deposit address. `out`: a sweep moved it on. */
  way: "in" | "out";
  asset: string;
  amount: bigint;
  other: string;
  ledger: number;
  closedAt: number;
  hash: string;
}

/**
 * Token transfers into and out of a deposit address, read from the RPC node's
 * event store. That store only reaches back about a week, so older movements
 * are not listed.
 */
async function read(report: Report, from: number): Promise<{ found: Movement[]; next: number }> {
  const sdk = await loadSdk();
  const { Address, scValToNative, xdr } = await import("@stellar/stellar-sdk");
  const server = sdk.connect(sdk.TESTNET);
  const transfer = xdr.ScVal.scvSymbol("transfer").toXDR("base64");
  const self = new Address(report.deposit).toScVal().toXDR("base64");
  const contractIds = report.assets.map((a) => a.contract);
  const ask = (startLedger: number) =>
    server.getEvents({
      startLedger,
      limit: 200,
      filters: [
        { type: "contract", contractIds, topics: [[transfer, "*", self, "**"]] },
        { type: "contract", contractIds, topics: [[transfer, self, "*", "**"]] },
      ],
    });
  let page;
  try {
    page = await ask(from);
  } catch {
    // The start had fallen out of the node's window. Begin at the oldest ledger it still has.
    const latest = await server.getLatestLedger();
    page = await ask(Math.max(from, latest.sequence - 100_000));
  }
  const found = page.events.flatMap((event): Movement[] => {
    const [, sender, receiver] = event.topic.map((t) => scValToNative(t) as string);
    const value = scValToNative(event.value) as bigint | { amount: bigint };
    const way = receiver === report.deposit ? "in" : "out";
    const sum = typeof value === "bigint" ? value : value.amount;
    // Creating the account records a transfer of nothing. It is not a payment.
    if (sum <= 0n) return [];
    return [
      {
        id: event.id,
        way,
        asset: event.contractId?.contractId() ?? "",
        amount: sum,
        other: (way === "in" ? sender : receiver) ?? "",
        ledger: event.ledger,
        closedAt: Date.parse(event.ledgerClosedAt),
        hash: event.txHash,
      },
    ];
  });
  return { found, next: page.latestLedger };
}

export function useActivity(report: Report | null): Movement[] {
  const [list, setList] = useState<Movement[]>([]);
  const cursor = useRef<number | null>(null);
  const busy = useRef(false);
  const ledger = report?.ledger;
  useEffect(() => {
    if (!report || report.links.length === 0 || busy.current) return;
    busy.current = true;
    const from = cursor.current ?? Math.min(...report.links.map((l) => l.minLedger)) - 30;
    read(report, from)
      .then(({ found, next }) => {
        cursor.current = next;
        if (found.length) setList((prev) => [...prev, ...found.filter((f) => !prev.some((p) => p.id === f.id))].sort((a, b) => b.ledger - a.ledger));
      })
      .catch(() => {})
      .finally(() => {
        busy.current = false;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ledger]);
  return list;
}

/** What a contract wallet holds of each asset an address accepts. */
export function useBalances(report: Report | null): Map<string, bigint> {
  const [held, setHeld] = useState<Map<string, bigint>>(new Map());
  const ledger = report?.ledger;
  useEffect(() => {
    if (!report?.destination) return;
    let alive = true;
    void (async () => {
      const sdk = await loadSdk();
      const { Asset } = await import("@stellar/stellar-sdk");
      const server = sdk.connect(sdk.TESTNET);
      const entries = await Promise.all(
        report.assets.map(async (a) => {
          const [code, issuer] = a.name.split(":");
          const asset = a.name === "native" ? Asset.native() : new Asset(code!, issuer!);
          const balance = await server.getSACBalance(report.destination!, asset, sdk.TESTNET.passphrase).catch(() => null);
          return [a.contract, BigInt(balance?.balanceEntry?.amount ?? "0")] as const;
        }),
      );
      if (alive) setHeld(new Map(entries));
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ledger, report?.destination]);
  return held;
}
