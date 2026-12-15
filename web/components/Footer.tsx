import Link from "next/link";
import { REPO } from "@/lib/site";

export function Footer({ compact = false }: { compact?: boolean }) {
  return (
    <footer className={`footer ${compact ? "footer-compact" : ""}`}>
      {compact ? null : (
        <div className="footer-call">
          <h2>
            Give your wallet an address <em>an exchange can pay.</em>
          </h2>
          <Link className="button button-light" href="/open">
            Open a letterbox
          </Link>
        </div>
      )}
      <div className="footer-base">
        <p className="brand">
          <span className="brand-slot" aria-hidden="true" />
          Letterbox
        </p>
        <p>Runs on Stellar testnet. Test money only.</p>
        <nav>
          <Link href="/#how">How it works</Link>
          <Link href="/#limits">Limits</Link>
          <Link href="/#proof">Proof</Link>
          {REPO ? (
            <a href={REPO} target="_blank" rel="noreferrer">
              Source
            </a>
          ) : null}
        </nav>
      </div>
    </footer>
  );
}
