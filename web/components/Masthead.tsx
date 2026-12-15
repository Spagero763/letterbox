"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

const LINKS = [
  ["/#how", "How it works"],
  ["/#schedule", "The schedule"],
  ["/#limits", "Limits"],
  ["/#proof", "Proof"],
] as const;

/** Site header. Sits clear over the hero, then picks up a blurred ground once the page scrolls. */
export function Masthead({ overBlue = false }: { overBlue?: boolean }) {
  const [stuck, setStuck] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <>
      <header className="masthead" data-stuck={stuck} data-open={open} data-over-blue={overBlue}>
        <Link className="brand" href="/">
          <span className="brand-slot" aria-hidden="true" />
          Letterbox
        </Link>
        <nav>
          {LINKS.map(([href, label]) => (
            <Link key={href} href={href}>
              {label}
            </Link>
          ))}
          <button className="menu-toggle" aria-expanded={open} aria-controls="menu-sheet" onClick={() => setOpen((o) => !o)}>
            {open ? "Close" : "Menu"}
          </button>
          <Link className={`button button-small ${overBlue && !stuck ? "button-light" : ""}`} href="/open">
            Open a letterbox
          </Link>
        </nav>
      </header>
      {open ? (
        <div className="menu-sheet" id="menu-sheet">
          {LINKS.map(([href, label]) => (
            <Link key={href} href={href} onClick={() => setOpen(false)}>
              {label}
            </Link>
          ))}
          <Link className="button" href="/open" onClick={() => setOpen(false)}>
            Open a letterbox
          </Link>
        </div>
      ) : null}
    </>
  );
}
