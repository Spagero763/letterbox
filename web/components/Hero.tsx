"use client";

import Link from "next/link";
import { Envelope } from "./Envelope";
import { useSpecimen } from "./Specimen";
import { TestPost } from "./TestPost";
import { dateOf, day } from "@/lib/format";

export function Hero() {
  const { shown: current, live, landings, clock, periods } = useSpecimen();
  const used = periods.filter((p) => p.state === "used").length;
  const end = periods.at(-1)?.lapses;

  return (
    <section className="hero">
      <div className="hero-copy">
        <p className="eyebrow">For passkey wallets on Stellar</p>
        <h1>
          A deposit address with <em>no key.</em>
        </h1>
        <p className="lede">
          Exchanges can only pay G addresses, and a passkey wallet does not have one. Letterbox makes one that{" "}
          <strong>nobody can sign for</strong>. Everything it will ever do was signed in advance, and all of it sends your money to
          your wallet.
        </p>
        <div className="hero-actions">
          <Link className="button" href="/open">
            Make my address
          </Link>
          <Link className="textlink" href="/#limits">
            Read the limits first
          </Link>
        </div>
        <div className="hero-post">
          {current ? (
            <TestPost exchange={current.exchange} deposit={current.deposit} wallet={current.wallet} onChange={() => void live.refresh()} />
          ) : (
            <p className="testpost-status">Opening the address shown on the right. On a fresh start that takes about a minute.</p>
          )}
        </div>
      </div>
      <div className="hero-panel on-blue">
        <div className="hero-envelope">
          <Envelope report={live.report} clock={clock} landings={landings} mine={live.mine} />
        </div>
        <div className="facts">
          <div>
            <h3>{end ? day(dateOf(end, clock)) : "A known end"}</h3>
            <p>Covered until then. The end ledger is fixed on chain the day the address is made.</p>
          </div>
          <div>
            <h3>{periods.length ? `${used} of ${periods.length} used` : "Signed in advance"}</h3>
            <p>{periods.length || "Its"} renewals, written before the key was thrown away.</p>
          </div>
          <div>
            <h3>Stamps are transactions</h3>
            <p>Each engraving is drawn from its transaction&apos;s hash, so no two match.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
