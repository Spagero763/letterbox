"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

/** Site header. Sits clear over the hero, then picks up a blurred ground once the page scrolls. */
export function Masthead({ overBlue = false }: { overBlue?: boolean }) {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <header className="masthead" data-stuck={stuck} data-over-blue={overBlue}>
      <Link className="brand" href="/">
        <span className="brand-slot" aria-hidden="true" />
        Letterbox
      </Link>
      <nav>
        <Link href="/#how">How it works</Link>
        <Link href="/#schedule">The schedule</Link>
        <Link href="/#limits">Limits</Link>
        <Link href="/#proof">Proof</Link>
        <Link className={`button button-small ${overBlue && !stuck ? "button-light" : ""}`} href="/open">
          Open a letterbox
        </Link>
      </nav>
    </header>
  );
}
