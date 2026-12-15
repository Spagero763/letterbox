"use client";

import { animate, motion, useInView, useMotionValue, useTransform } from "motion/react";
import { useEffect, useRef } from "react";

const inView = { once: true, margin: "-18% 0px" } as const;

function Letters({ windows }: { windows: string[] }) {
  const ref = useRef<SVGSVGElement>(null);
  const seen = useInView(ref, inView);
  const shown = windows.slice(0, 5);
  return (
    <svg ref={ref} className="vignette" viewBox="0 0 320 200" aria-hidden="true">
      {shown.map((label, i) => (
        <motion.g
          key={i}
          initial={{ opacity: 0, y: 26, rotate: 0 }}
          animate={seen ? { opacity: 1, y: 0, rotate: (i - 2) * 2.4 } : {}}
          transition={{ delay: 0.18 * i, type: "spring", stiffness: 160, damping: 17 }}
          style={{ transformOrigin: "160px 190px" }}
        >
          <rect className="v-paper" x={34 + i * 24} y={30 + i * 19} width="156" height="68" />
          <path className="v-line" d={`M${34 + i * 24} ${30 + i * 19} l78 34 l78 -34`} />
          <rect className="v-stampbox" x={162 + i * 24} y={36 + i * 19} width="20" height="24" />
          <text className="v-text" x={42 + i * 24} y={90 + i * 19}>
            {label}
          </text>
        </motion.g>
      ))}
    </svg>
  );
}

function KeyOff({ signers }: { signers: number }) {
  const ref = useRef<SVGSVGElement>(null);
  const seen = useInView(ref, inView);
  const weight = useMotionValue(1);
  const text = useTransform(weight, (v) => v.toFixed(0));
  useEffect(() => {
    if (!seen) return;
    const controls = animate(weight, 0, { delay: 1.1, duration: 0.5 });
    return () => controls.stop();
  }, [seen, weight]);
  return (
    <svg ref={ref} className="vignette" viewBox="0 0 320 200" aria-hidden="true">
      <g className="v-key">
        <circle cx="74" cy="78" r="26" />
        <circle cx="74" cy="78" r="9" />
        <path d="M100 78 h96 v18 M172 78 v14 M152 78 v10" />
      </g>
      <motion.path
        className="v-strike"
        d="M34 122 L214 34"
        initial={{ pathLength: 0 }}
        animate={seen ? { pathLength: 1 } : {}}
        transition={{ delay: 1.1, duration: 0.45, ease: "easeOut" }}
      />
      <text className="v-text" x="232" y="62">
        key weight
      </text>
      <motion.text className="v-big" x="232" y="104">
        {text}
      </motion.text>
      <text className="v-text" x="34" y="150">
        signers: {signers} transaction hashes
      </text>
      {Array.from({ length: signers }, (_, i) => (
        <motion.rect
          key={i}
          className="v-hash"
          x={34 + (i % 20) * 12.6}
          y={160 + Math.floor(i / 20) * 14}
          width="9"
          height="9"
          initial={{ opacity: 0, scale: 0.2 }}
          animate={seen ? { opacity: 1, scale: 1 } : {}}
          transition={{ delay: 0.25 + i * 0.035, duration: 0.2 }}
        />
      ))}
    </svg>
  );
}

function Slot() {
  const ref = useRef<SVGSVGElement>(null);
  const seen = useInView(ref, inView);
  return (
    <svg ref={ref} className="vignette" viewBox="0 0 320 200" aria-hidden="true">
      <defs>
        <clipPath id="slot-clip">
          <rect x="0" y="0" width="320" height="117" />
        </clipPath>
      </defs>
      <rect className="v-door" x="60" y="96" width="200" height="74" />
      <rect className="v-slot" x="92" y="114" width="136" height="12" />
      <g clipPath="url(#slot-clip)">
        <motion.g
          initial={{ y: -8, rotate: -8 }}
          animate={seen ? { y: [-8, 30, 30, 66], rotate: [-8, 0, 0, 0] } : {}}
          transition={{ delay: 0.4, duration: 2.2, times: [0, 0.35, 0.55, 1], ease: "easeInOut" }}
          style={{ transformOrigin: "160px 60px" }}
        >
          <rect className="v-paper" x="104" y="22" width="112" height="62" />
          <path className="v-line" d="M104 22 l56 28 l56 -28" />
          <text className="v-text" x="112" y="76">
            payment · 25 XLM
          </text>
        </motion.g>
      </g>
      <text className="v-text v-on-door" x="160" y="152" textAnchor="middle">
        G… any exchange can pay this
      </text>
    </svg>
  );
}

function Pull() {
  const ref = useRef<SVGSVGElement>(null);
  const seen = useInView(ref, inView);
  return (
    <svg ref={ref} className="vignette" viewBox="0 0 320 200" aria-hidden="true">
      <rect className="v-paper" x="14" y="88" width="78" height="62" />
      <text className="v-text" x="53" y="104" textAnchor="middle">
        account
      </text>
      <text className="v-text v-strong" x="53" y="118" textAnchor="middle">
        G…
      </text>
      <rect className="v-door" x="121" y="88" width="78" height="62" />
      <text className="v-text v-on-door" x="160" y="104" textAnchor="middle">
        forwarder
      </text>
      <text className="v-text v-on-door v-strong" x="160" y="118" textAnchor="middle">
        sweep()
      </text>
      <rect className="v-paper" x="228" y="88" width="78" height="62" />
      <text className="v-text" x="267" y="104" textAnchor="middle">
        wallet
      </text>
      <text className="v-text v-strong" x="267" y="118" textAnchor="middle">
        C…
      </text>
      <path className="v-arrow" d="M92 136 H121 M199 136 H228" />
      <path className="v-arrowhead" d="M222 131 l8 5 l-8 5 z" />
      <motion.g
        initial={{ opacity: 0, y: -22 }}
        animate={seen ? { opacity: 1, y: 0 } : {}}
        transition={{ delay: 0.3, type: "spring", stiffness: 200, damping: 16 }}
      >
        <rect className="v-paper" x="20" y="32" width="66" height="36" />
        <path className="v-line" d="M20 32 l33 16 l33 -16" />
        <path className="v-arrow" d="M53 68 V88" />
        <text className="v-text" x="94" y="46">
          a link: &quot;approve the forwarder&quot;
        </text>
        <text className="v-text" x="94" y="60">
          posted by anyone, signed by no one
        </text>
      </motion.g>
      <motion.circle
        className="v-coin"
        r="6"
        cy="136"
        initial={{ cx: 53, opacity: 0 }}
        animate={seen ? { cx: [53, 53, 160, 267], opacity: [0, 1, 1, 1] } : {}}
        transition={{ delay: 1.1, duration: 2, times: [0, 0.1, 0.55, 1], ease: "easeInOut" }}
      />
      <text className="v-text" x="160" y="176" textAnchor="middle">
        the only place it can go
      </text>
    </svg>
  );
}

export function HowItWorks({ windows, signers }: { windows: string[]; signers: number }) {
  const steps = [
    {
      art: <Letters windows={windows} />,
      title: "Every instruction is written first",
      body: `A fresh key signs nothing. Instead ${signers || "twenty"} transactions are built, and each says one thing: the forwarder may take what is here until a given ledger. Their hashes will be the account's only signers.`,
    },
    {
      art: <KeyOff signers={signers || 20} />,
      title: "Then the key is switched off",
      body: "One transaction creates the account, installs those hashes and sets the weight of its own key to zero. After that no signature exists that the account will accept. The key is thrown away, and it would not matter if it were kept.",
    },
    {
      art: <Slot />,
      title: "An exchange pays it like any account",
      body: "It is an ordinary G address with ordinary trustlines, holding no lumens of its own because a sponsor backs its reserves. Payments land and wait.",
    },
    {
      art: <Pull />,
      title: "Anyone posts the next instruction",
      body: "A record of every pre-built transaction is stored on chain, enough for anyone to rebuild it exactly. When one's ledger window opens, anybody can submit it and pay the fee. All it does is approve the forwarder, and the forwarder has one destination.",
    },
  ];
  return (
    <div className="steps">
      {steps.map((step, i) => (
        <article className="step" key={step.title}>
          {step.art}
          <p className="step-number mono">Step {i + 1}</p>
          <h3>{step.title}</h3>
          <p>{step.body}</p>
        </article>
      ))}
    </div>
  );
}
