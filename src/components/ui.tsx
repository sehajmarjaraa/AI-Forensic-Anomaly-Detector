import { useEffect, useRef, useState } from "react";
import type { MathItem, SeriesPoint, Severity } from "../engine/types";

// ---------- formatting ----------

export function fmt(value: number | null, unit: string): string {
  if (value == null) return "—";
  switch (unit) {
    case "days": return `${value.toFixed(1)}d`;
    case "pct": return `${value.toFixed(1)}%`;
    case "x": return `${value.toFixed(2)}×`;
    case "ratio": return `${value > 0 ? "+" : ""}${value.toFixed(3)}`;
    case "score": return value.toFixed(2);
    case "usd": return fmtUsd(value);
    default: return value.toFixed(2);
  }
}

export function fmtUsd(v: number | null): string {
  if (v == null) return "—";
  const a = Math.abs(v);
  const s = v < 0 ? "−" : "";
  if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(0)}K`;
  return `${s}$${a.toFixed(2)}`;
}

export const sevText: Record<Severity, string> = {
  red: "text-neg", amber: "text-warn", green: "text-pos",
};
export const sevBg: Record<Severity, string> = {
  red: "bg-neg", amber: "bg-warn", green: "bg-pos",
};

// ---------- count-up ----------

export function CountUp({ value, format, className }: { value: number | null; format: (v: number) => string; className?: string }) {
  const [display, setDisplay] = useState<number | null>(value);
  const fromRef = useRef<number | null>(null);
  useEffect(() => {
    if (value == null) { setDisplay(null); return; }
    const from = fromRef.current ?? 0;
    fromRef.current = value;
    const t0 = performance.now();
    const dur = 700;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      setDisplay(from + (value - from) * e);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <span className={`num ${className ?? ""}`}>{display == null ? "—" : format(display)}</span>;
}

// ---------- sparkline ----------

export function Sparkline({ series, severity = "green", w = 120, h = 32 }: { series: SeriesPoint[]; severity?: Severity; w?: number; h?: number }) {
  const pts = series.filter((s) => s.value != null) as { fy: number; value: number }[];
  if (pts.length < 2) return <div style={{ width: w, height: h }} className="flex items-center text-faint text-[10px]">insufficient data</div>;
  const xs = series.map((_, i) => i);
  const min = Math.min(...pts.map((p) => p.value));
  const max = Math.max(...pts.map((p) => p.value));
  const span = max - min || 1;
  const X = (i: number) => 2 + (i / (series.length - 1)) * (w - 4);
  const Y = (v: number) => h - 4 - ((v - min) / span) * (h - 8);
  let d = "";
  series.forEach((s, i) => {
    if (s.value == null) return;
    d += (d ? " L" : "M") + `${X(xs[i]).toFixed(1)} ${Y(s.value).toFixed(1)}`;
  });
  const last = pts.at(-1)!;
  const lastIdx = series.findIndex((s) => s.fy === last.fy);
  const color = severity === "red" ? "var(--color-neg)" : severity === "amber" ? "var(--color-warn)" : "var(--color-dim)";
  return (
    <svg width={w} height={h} className="overflow-visible shrink-0" aria-hidden>
      <path className="sparkpath" d={d} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={X(lastIdx)} cy={Y(last.value)} r="2.4" fill={color} />
    </svg>
  );
}

// ---------- show-the-math table ----------

export function MathTable({ items }: { items: MathItem[] }) {
  return (
    <table className="w-full text-[12px] mt-2">
      <thead>
        <tr className="text-faint text-left">
          <th className="font-medium py-1 pr-2">Line item</th>
          <th className="font-medium py-1 pr-2 text-right">Value</th>
          <th className="font-medium py-1 pr-2 hidden sm:table-cell">XBRL tag</th>
          <th className="font-medium py-1 hidden md:table-cell">As of / filed</th>
        </tr>
      </thead>
      <tbody>
        {items.map((it, i) => (
          <tr key={i} className="border-t hairline align-top">
            <td className="py-1.5 pr-2 text-dim">{it.label}</td>
            <td className="py-1.5 pr-2 text-right num text-ink whitespace-nowrap">{it.value == null ? "null" : fmtUsd(it.value)}</td>
            <td className="py-1.5 pr-2 num text-[10.5px] text-faint break-all hidden sm:table-cell">{it.tag ?? "—"}</td>
            <td className="py-1.5 num text-[10.5px] text-faint whitespace-nowrap hidden md:table-cell">
              {it.end ?? "—"}{it.filed ? ` / filed ${it.filed}` : ""}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Disclosure({ summary, children, mono = false }: { summary: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <details className="group">
      <summary className={`text-[12px] ${mono ? "num" : ""} text-accent/90 hover:text-accent select-none`}>
        <span className="chev mr-1">▸</span>{summary}
      </summary>
      <div className="pt-1">{children}</div>
    </details>
  );
}

export function SectionTitle({ kicker, title, sub }: { kicker: string; title: string; sub?: string }) {
  return (
    <div className="mb-6">
      <div className="num text-[11px] uppercase tracking-[0.18em] text-accent mb-2">{kicker}</div>
      <h2 className="text-xl sm:text-2xl font-semibold tracking-tight">{title}</h2>
      {sub && <p className="text-dim text-sm mt-1.5 max-w-2xl leading-relaxed">{sub}</p>}
    </div>
  );
}
