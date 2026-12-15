"use client";

import { motion, useInView } from "motion/react";
import { useRef } from "react";
import { useSpecimen } from "./Specimen";
import { dateOf, day } from "@/lib/format";

interface Slip {
  outcome: string;
  title: string;
  body: string;
}

export function Limits() {
  const { periods, clock, report } = useSpecimen();
  const ref = useRef<HTMLDivElement>(null);
  const seen = useInView(ref, { once: true, margin: "-12% 0px" });
  const end = periods.at(-1)?.lapses;
  const last = end ? day(dateOf(end, clock)) : "a set day";
  const reserves = report ? report.links.length + 3 + report.assets.filter((a) => a.trustline !== "not needed").length : 24;

  const slips: Slip[] = [
    {
      outcome: "Lost",
      title: "A payment after the last ledger",
      body: `Every address ends. The final ledger is set when the address is made and stored on chain; for the one on this page it falls on ${last}. After it no instruction is left, and a payment that still arrives stays in the account for good.`,
    },
    {
      outcome: "Waits",
      title: "A renewal nobody posts",
      body: "Each period has a first try and a spare that opens later. If neither is posted, deposits sit in the account until the next period's instruction lands. In the last period there is no next one.",
    },
    {
      outcome: "Waits",
      title: "An instruction that fails",
      body: "A transaction that lands and fails still uses up its place in the queue. The spare covers one failure per asset per period. A second failure means waiting for the next period.",
    },
    {
      outcome: "Cannot land",
      title: "Fees above the ceiling",
      body: "Each instruction carries its own limits, fixed on the day it was built: four times the computation it measured and a resource fee of at most 2 XLM. If an approval ever costs the network more than that, the instruction cannot be included.",
    },
    {
      outcome: "Cannot land",
      title: "A protocol change",
      body: "If a later protocol changes how these transactions are hashed, priced or authorised, the remaining ones can stop working. Nobody can write replacements, because nobody can sign.",
    },
    {
      outcome: "Bounces",
      title: "An asset it was not opened for",
      body: "The account has trustlines only for the assets chosen when it was opened. The network refuses anything else and the money stays with the sender.",
    },
    {
      outcome: "Stuck",
      title: "A claimable balance",
      body: "Claiming takes a signature, and this account has none to give. Someone who creates a claimable balance for it, with no other claimant, has locked that money.",
    },
    {
      outcome: "Bounces or stuck",
      title: "An issuer that freezes",
      body: "An asset whose issuer can freeze or must authorise trustlines can do so here too. Deposits then bounce, or sit until the issuer lifts it.",
    },
    {
      outcome: "Locked",
      title: "The sponsor taking back its reserve",
      body: `The sponsor backs the account's ${reserves} reserves, ${reserves / 2} XLM. While lumens sit unswept in the address it can withdraw that backing, and the account then holds its own reserve out of that deposit. It cannot do this to an empty address, it never touches other assets, and it cannot send a deposit anywhere. The address keeps working and still passes every check.`,
    },
    {
      outcome: "Needs a restore",
      title: "Archived instructions",
      body: "The stored records of the instructions pay rent like all contract data. Upkeep extends them. If they are ever archived, anyone can restore them with one transaction, but this build does not do that for you.",
    },
    {
      outcome: "Not yet",
      title: "Mainnet",
      body: "Everything on this page runs on Stellar testnet with a stand-in exchange. It has not been run with real money.",
    },
  ];

  return (
    <div className="slips" ref={ref}>
      {slips.map((slip, i) => (
        <article className="slip" key={slip.title}>
          <motion.p
            className="slip-outcome"
            initial={{ opacity: 0, scale: 1.7, rotate: -9 }}
            animate={seen ? { opacity: 1, scale: 1, rotate: i % 2 ? -3 : -5 } : {}}
            transition={{ delay: 0.15 + i * 0.09, type: "spring", stiffness: 420, damping: 32 }}
          >
            {slip.outcome}
          </motion.p>
          <h3>{slip.title}</h3>
          <p>{slip.body}</p>
        </article>
      ))}
    </div>
  );
}

const PARTIES = [
  ["An exchange", "Its own keys", "No", "Send to the address after it has ended"],
  ["The sponsor", "The key that paid for setup and backs the reserves", "No", "Take back its reserve while lumens sit unswept, which holds that much of the deposit in the account"],
  ["Whoever posts instructions", "Nothing. Any funded account will do", "No", "Not post them. Anyone else then can"],
  ["The forwarder contract", "No key, no owner, no upgrade", "Only into your wallet", "Nothing else. It has one function"],
  ["You", "The passkey for your wallet", "Yes, once it is in the wallet", ""],
];

export function Parties() {
  return (
    <div className="parties">
      <h3>Who can do what</h3>
      <div className="parties-table" role="table">
        <div role="row" className="parties-head">
          <span role="columnheader">Party</span>
          <span role="columnheader">What it holds</span>
          <span role="columnheader">Can it move a deposit?</span>
          <span role="columnheader">The worst it can do</span>
        </div>
        {PARTIES.map(([party, holds, moves, worst]) => (
          <div role="row" key={party}>
            <strong role="cell">{party}</strong>
            <span role="cell">{holds}</span>
            <span role="cell">{moves}</span>
            <span role="cell">{worst || "Lose the passkey. That is a wallet problem, and Letterbox does not change it"}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
