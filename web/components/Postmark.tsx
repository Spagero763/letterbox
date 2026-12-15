interface Props {
  top: string;
  bottom: string;
  lines: [string, string];
  /** Cancellation waves to the right of the ring, as a sorting machine leaves them. */
  waves?: boolean;
  className?: string;
}

/** A circular date stamp. Only ever drawn for something a ledger has recorded. */
export function Postmark({ top, bottom, lines, waves = false, className = "" }: Props) {
  const id = `pm${(top + bottom).replace(/[^a-z0-9]/gi, "").slice(0, 24)}`;
  return (
    <svg className={`postmark ${className}`} viewBox={waves ? "0 0 190 100" : "0 0 100 100"} aria-hidden="true">
      <defs>
        <path id={`${id}a`} d="M 14 50 A 36 36 0 0 1 86 50" />
        <path id={`${id}b`} d="M 11.5 50 A 38.5 38.5 0 0 0 88.5 50" />
      </defs>
      <circle cx="50" cy="50" r="46" />
      <circle cx="50" cy="50" r="43.2" strokeWidth="0.7" />
      <circle cx="50" cy="50" r="27" strokeWidth="0.9" />
      <text className="postmark-ring">
        <textPath href={`#${id}a`} startOffset="50%" textAnchor="middle">
          {top}
        </textPath>
      </text>
      <text className="postmark-ring">
        <textPath href={`#${id}b`} startOffset="50%" textAnchor="middle">
          {bottom}
        </textPath>
      </text>
      <text className="postmark-date" x="50" y="48" textAnchor="middle">
        {lines[0]}
      </text>
      <text className="postmark-date" x="50" y="60" textAnchor="middle">
        {lines[1]}
      </text>
      {waves
        ? [28, 39, 50, 61, 72].map((y) => (
            <path key={y} d={`M 100 ${y} q 7.5 -6 15 0 t 15 0 t 15 0 t 15 0 t 15 0 t 15 0`} strokeWidth="1.5" />
          ))
        : null}
    </svg>
  );
}
