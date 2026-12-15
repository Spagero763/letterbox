import { rosette } from "@/lib/postal";

export type StampState = "waiting" | "open" | "used" | "lost";

interface Props {
  /** Hash that seeds the engraving: the stamp is a picture of this transaction. */
  hash: string;
  numeral: string;
  /** Top line inside the frame, for example the asset. */
  caption?: string;
  /** Two short lines under the engraving. */
  lines: [string, string];
  state: StampState;
  title?: string;
}

const PERF = { across: 9, down: 11 };

/** One postage stamp, 84 by 108, perforated on all sides. */
export function Stamp({ hash, numeral, caption = "LETTERBOX", lines, state, title }: Props) {
  const { path, rings } = rosette(hash);
  const id = `r${hash.slice(0, 10)}`;
  const holes: [number, number][] = [];
  for (let i = 0; i <= PERF.across; i++) holes.push([i * (84 / PERF.across), 0], [i * (84 / PERF.across), 108]);
  for (let i = 1; i < PERF.down; i++) holes.push([0, i * (108 / PERF.down)], [84, i * (108 / PERF.down)]);
  return (
    <svg className={`stamp stamp-${state}`} viewBox="-3 -3 90 114" role="img" aria-label={title ?? `Stamp ${numeral}, ${state}`}>
      {title ? <title>{title}</title> : null}
      <rect className="stamp-paper" x="0" y="0" width="84" height="108" />
      {holes.map(([x, y], i) => (
        <circle key={i} className="stamp-hole" cx={x} cy={y} r="2.1" />
      ))}
      <rect className="stamp-frame" x="6.5" y="6.5" width="71" height="95" />
      <rect className="stamp-rule" x="9" y="9" width="66" height="90" />
      <text className="stamp-caption" x="42" y="19.5" textAnchor="middle">
        {caption}
      </text>
      <defs>
        <path id={id} d={path} />
      </defs>
      <g transform="translate(18 25) scale(0.48)">
        {rings.map((ring, i) => (
          <use
            key={i}
            href={`#${id}`}
            className="stamp-ring"
            transform={`rotate(${ring.turn.toFixed(2)} 50 50) translate(${(50 * (1 - ring.scale)).toFixed(2)} ${(50 * (1 - ring.scale)).toFixed(2)}) scale(${ring.scale.toFixed(3)})`}
          />
        ))}
      </g>
      <circle className="stamp-boss" cx="42" cy="49" r="7.2" />
      <text className="stamp-numeral" x="42" y="52.6" textAnchor="middle">
        {numeral}
      </text>
      <text className="stamp-line" x="12" y="85">
        {lines[0]}
      </text>
      <text className="stamp-line stamp-line-soft" x="12" y="93.5">
        {lines[1]}
      </text>
      {state === "open" ? (
        <g>
          <rect className="stamp-flag" x="50" y="78.5" width="23" height="9" />
          <text className="stamp-flag-text" x="61.5" y="85.2" textAnchor="middle">
            OPEN
          </text>
        </g>
      ) : null}
      {state === "lost" ? (
        <g className="stamp-void">
          <line x1="8" y1="100" x2="76" y2="8" />
          <line x1="8" y1="92" x2="70" y2="8" />
        </g>
      ) : null}
    </svg>
  );
}
