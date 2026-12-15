import type { Metadata } from "next";
import { Footer } from "@/components/Footer";
import { Masthead } from "@/components/Masthead";
import { OpenFlow } from "@/components/OpenFlow";

export const metadata: Metadata = { title: "Open a letterbox" };

export default function Open() {
  return (
    <>
      <Masthead />
      <main className="page">
        <header className="page-head">
          <p className="eyebrow">Testnet</p>
          <h1>Open a letterbox</h1>
          <p className="lede">
            A deposit address for one wallet. It costs you nothing here: the service sponsors the account, and the money on it is test
            money.
          </p>
        </header>
        <OpenFlow />
      </main>
      <Footer compact />
    </>
  );
}
