import type { ReactNode } from "react";

interface Props {
  id: string;
  number: string;
  title: ReactNode;
  intro?: ReactNode;
  tone?: "ground" | "paper" | "blue";
  children: ReactNode;
}

export function Section({ id, number, title, intro, tone = "ground", children }: Props) {
  return (
    <section id={id} className={`section section-${tone} ${tone === "blue" ? "on-blue" : ""}`}>
      <header className="section-head">
        <p className="section-number mono">{number}</p>
        <h2>{title}</h2>
        {intro ? <div className="section-intro">{intro}</div> : null}
      </header>
      {children}
    </section>
  );
}
