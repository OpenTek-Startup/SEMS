/**
 * A strip of key figures (label, value, note) divided by thin lines: one
 * panel rather than a box per figure.
 */
export default function FigureStrip({
  items,
  mono = false,
  className = "mt-4",
}: {
  items: { label: string; value: string; note?: string; alert?: boolean }[];
  mono?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] ${className}`}
    >
      {items.map((c) => (
        <div key={c.label} className="bg-white px-4 py-3.5">
          <p className="text-[13px] text-muted">{c.label}</p>
          <p className={`mt-1 text-[22px] leading-tight font-semibold tabular-nums ${mono ? "font-mono" : ""} ${c.alert ? "text-err" : ""}`}>{c.value}</p>
          {c.note && <p className="mt-0.5 text-xs text-muted">{c.note}</p>}
        </div>
      ))}
    </div>
  );
}
