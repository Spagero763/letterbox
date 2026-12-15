import { verify } from "@letterbox/sdk";
import { Declaration } from "@/components/Declaration";
import { Footer } from "@/components/Footer";
import { Hero } from "@/components/Hero";
import { Limits, Parties } from "@/components/Limits";
import { HowLive, RoutesLive, ScheduleLive } from "@/components/Live";
import { Masthead } from "@/components/Masthead";
import { Problem } from "@/components/Problem";
import { Proof } from "@/components/Proof";
import { Section } from "@/components/Section";
import { Source } from "@/components/Source";
import { type Shown, SpecimenProvider } from "@/components/Specimen";
import { keyOf, network, server } from "@/lib/server/cast";
import { specimen } from "@/lib/server/specimen";
import { pack } from "@/lib/snapshot";

export const dynamic = "force-dynamic";

/** The standing address and a first reading of it, if both can be had quickly. */
async function shown(): Promise<Shown | null> {
  const soon = new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_500));
  try {
    const found = await Promise.race([specimen(), soon]);
    if (!found) return null;
    const exchange = keyOf("exchange").publicKey();
    const report = await Promise.race([verify(server, network, { deposit: found.deposit }), soon]);
    return { ...found, exchange, snapshot: report ? pack(report) : null };
  } catch {
    return null;
  }
}

export default async function Home() {
  return (
    <SpecimenProvider shown={await shown()}>
      <Masthead overBlue />
      <main>
        <Hero />

        <Section
          id="problem"
          number="01"
          title={
            <>
              An exchange <em>cannot pay</em> a passkey wallet.
            </>
          }
          intro={
            <>
              <p>
                A passkey wallet on Stellar is a contract, and its address starts with C. The payment an exchange sends when you
                withdraw only accepts an account, an address that starts with G.
              </p>
              <p>So the withdrawal form rejects your wallet. Below, your browser builds that payment both ways.</p>
            </>
          }
        >
          <Problem />
          <RoutesLive />
        </Section>

        <Section
          id="how"
          number="02"
          tone="paper"
          title={
            <>
              Sign everything first. <em>Then remove the key.</em>
            </>
          }
          intro={
            <p>
              A Stellar account can name the hash of a transaction as a signer. That transaction is then allowed once, with no
              signature, by whoever submits it. Letterbox makes those the only signers an account has.
            </p>
          }
        >
          <HowLive />
          <Source />
        </Section>

        <Section
          id="schedule"
          number="03"
          title={
            <>
              Its whole life fits on <em>one sheet.</em>
            </>
          }
          intro={
            <>
              <p>
                An approval on Stellar cannot outlive the network&apos;s storage limit, so the account renews it on a schedule: one
                stamp per asset per period, and a spare for each in case the first try fails.
              </p>
              <p>This is the real sheet for the address at the top of the page. Drag through it, or tear a stamp off.</p>
            </>
          }
        >
          <ScheduleLive />
        </Section>

        <Section
          id="limits"
          number="04"
          tone="blue"
          title={
            <>
              What it <em>does not</em> do.
            </>
          }
          intro={
            <p>
              An account that nobody can sign for cannot be rescued either. These are the ways money sent to a letterbox can wait, come
              back or be lost. Read them before you use one.
            </p>
          }
        >
          <Limits />
          <Parties />
        </Section>

        <Section
          id="proof"
          number="05"
          tone="paper"
          title={
            <>
              Do not take <em>our word</em> for it.
            </>
          }
          intro={
            <p>
              Whether an address is keyless is a fact on the ledger. Eight checks decide it. Your browser runs them against a public
              node for the address at the top of this page, and for any other you paste in.
            </p>
          }
        >
          <Declaration />
          <Proof />
        </Section>
      </main>
      <Footer />
    </SpecimenProvider>
  );
}
