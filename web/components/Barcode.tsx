import { barcode } from "@/lib/postal";

const SHAPES: [number, number][] = [
  [6, 6],
  [0, 12],
  [6, 12],
  [0, 18],
];

/** A Stellar address drawn as four-state postal bars. */
export function Barcode({ address }: { address: string }) {
  const bars = barcode(address);
  return (
    <svg className="barcode" viewBox={`0 0 ${bars.length * 3} 18`} preserveAspectRatio="none" role="img" aria-label={`Postal barcode of ${address}`}>
      {bars.map((bar, i) => {
        const [y, h] = SHAPES[bar]!;
        return <rect key={i} x={i * 3} y={y} width="1.3" height={h} />;
      })}
    </svg>
  );
}
