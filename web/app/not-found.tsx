import Link from "next/link";
import { Footer } from "@/components/Footer";
import { Masthead } from "@/components/Masthead";
import { Postmark } from "@/components/Postmark";

export default function NotFound() {
  return (
    <>
      <Masthead />
      <main className="page lost">
        <div className="lost-mark">
          <Postmark top="RETURN TO SENDER" bottom="ADDRESS UNKNOWN" lines={["404", "NO SUCH PAGE"]} waves />
        </div>
        <h1>
          Not known <em>at this address.</em>
        </h1>
        <p className="lede">Nothing lives at this page. If you were looking for a deposit address, it starts with G and has 56 characters.</p>
        <div className="hero-actions">
          <Link className="button" href="/">
            Back to the front
          </Link>
          <Link className="textlink" href="/open">
            Open a letterbox
          </Link>
        </div>
      </main>
      <Footer compact />
    </>
  );
}
