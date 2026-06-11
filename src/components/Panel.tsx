import { useMemo, useState } from "react";
import type { CompanyData, Panel, StressParams, Metric } from "../engine/types";
import { applyStress, computePanel } from "../engine/compute";
import { CountUp, Disclosure, MathTable, SectionTitle, Sparkline, fmt, fmtUsd, sevBg, sevText } from "./ui";

// ---------- metric grid ----------

function MetricCard({ m }: { m: Metric }) {
  return (
    <div className="bg-panel border hairline rounded-lg p-4 flex flex-col gap-2 rise">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[13px] font-medium text-dim">{m.name}</div>
          <div className="flex items-baseline gap-2 mt-1">
            <CountUp value={m.latest} format={(v) => fmt(v, m.unit)} className={`text-xl ${sevText[m.severity]}`} />
            {m.latestFy && <span className="num text-[10px] text-faint">FY{m.latestFy}</span>}
          </div>
        </div>
        <Sparkline series={m.series} severity={m.severity} w={104} h={30} />
      </div>
      <div className="num text-[10.5px] text-faint flex flex-wrap gap-x-2">
        {m.series.map((s) => (
          <span key={s.fy}>{String(s.fy).slice(2)}:{s.value == null ? "–" : fmt(s.value, m.unit).replace("d", "").replace("%", "").replace("×", "")}</span>
        ))}
      </div>
      {m.note && <div className="text-[11px] text-faint italic">{m.note}</div>}
      <Disclosure summary="show the math">
        <div className="num text-[11px] text-dim mt-1">{m.formula}</div>
        <div className="text-[11px] text-faint mt-1">{m.thresholdNote}</div>
        {m.math && <MathTable items={m.math.items} />}
      </Disclosure>
    </div>
  );
}

// ---------- score breakdowns ----------

function ZoneBadge({ zone }: { zone: string | null }) {
  const map: Record<string, string> = {
    safe: "text-pos border-pos/40",
    grey: "text-warn border-warn/40",
    distress: "text-neg border-neg/40",
  };
  if (!zone) return null;
  return <span className={`num text-[10px] uppercase tracking-widest border rounded-full px-2 py-0.5 ${map[zone]}`}>{zone}</span>;
}

export function ScoreBreakdowns({ panel }: { panel: Panel }) {
  const b = panel.beneish;
  const a = panel.altman;
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <div className="bg-panel border hairline rounded-lg p-5 rise">
        <div className="flex items-start justify-between">
          <div>
            <div className="text-[13px] font-medium text-dim">Beneish M-Score <span className="num text-faint">FY{b.fy}</span></div>
            <CountUp value={b.score} format={(v) => v.toFixed(2)} className={`text-3xl ${b.flagged ? "text-neg" : "text-pos"}`} />
          </div>
          <div className="text-right">
            <span className={`num text-[10px] uppercase tracking-widest border rounded-full px-2 py-0.5 ${b.flagged ? "text-neg border-neg/40" : b.flagged === false ? "text-pos border-pos/40" : "text-faint border-line"}`}>
              {b.flagged == null ? "n/a" : b.flagged ? "above −1.78" : "below −1.78"}
            </span>
            <div className="mt-2 flex justify-end"><Sparkline series={b.series} w={110} h={28} /></div>
          </div>
        </div>
        <div className="num text-[10.5px] text-faint mt-1">
          {b.series.map((s) => <span key={s.fy} className="mr-2">{String(s.fy).slice(2)}:{s.value?.toFixed(2) ?? "–"}</span>)}
        </div>
        <Disclosure summary="show the math — 8 components">
          <p className="text-[11px] text-faint mt-1 leading-relaxed">{b.note}</p>
          <div className="mt-2 space-y-1">
            {b.components.map((c) => (
              <details key={c.id} className="border-t hairline pt-1">
                <summary className="flex items-center justify-between text-[12px] py-1">
                  <span><span className="num text-accent">{c.id}</span> <span className="text-dim">{c.name}</span></span>
                  <span className="num text-ink">
                    {c.value == null ? "null→neutral" : c.value.toFixed(3)}
                    <span className="text-faint"> × {c.weight} = {c.contribution == null ? "—" : c.contribution.toFixed(3)}</span>
                  </span>
                </summary>
                <div className="num text-[11px] text-dim">{c.formula}</div>
                <MathTable items={c.items} />
              </details>
            ))}
          </div>
        </Disclosure>
      </div>

      <div className="bg-panel border hairline rounded-lg p-5 rise">
        <div className="flex items-start justify-between">
          <div>
            <div className="text-[13px] font-medium text-dim">
              Altman {a.variant === "original" ? "Z-Score" : "Z′-Score"} <span className="num text-faint">FY{a.fy}</span>
            </div>
            <CountUp value={a.score} format={(v) => v.toFixed(2)} className={`text-3xl ${a.zone === "distress" ? "text-neg" : a.zone === "grey" ? "text-warn" : "text-pos"}`} />
          </div>
          <div className="text-right">
            <ZoneBadge zone={a.zone} />
            <div className="mt-2 flex justify-end"><Sparkline series={a.series} w={110} h={28} /></div>
          </div>
        </div>
        <div className="num text-[10.5px] text-faint mt-1">
          Z′ trend: {a.series.map((s) => <span key={s.fy} className="mr-2">{String(s.fy).slice(2)}:{s.value?.toFixed(2) ?? "–"}</span>)}
        </div>
        <p className="text-[11px] text-faint mt-2 leading-relaxed">{a.variantNote}</p>
        <p className="text-[11px] text-faint mt-1 leading-relaxed">{a.seriesNote}</p>
        {a.components.length > 0 && (
          <Disclosure summary="show the math — 5 components">
            <div className="mt-2 space-y-1">
              {a.components.map((c) => (
                <details key={c.id} className="border-t hairline pt-1">
                  <summary className="flex items-center justify-between text-[12px] py-1">
                    <span><span className="num text-accent">{c.id}</span> <span className="text-dim">{c.name}</span></span>
                    <span className="num text-ink">
                      {c.value == null ? "null" : c.value.toFixed(3)}
                      <span className="text-faint"> × {c.weight} = {c.contribution == null ? "—" : c.contribution.toFixed(3)}</span>
                    </span>
                  </summary>
                  <MathTable items={c.items} />
                </details>
              ))}
            </div>
          </Disclosure>
        )}
      </div>
    </div>
  );
}

// ---------- red flags ----------

export function RedFlagList({ panel }: { panel: Panel }) {
  if (!panel.flags.length)
    return <div className="text-pos text-sm border hairline bg-panel rounded-lg p-4">No thresholds crossed by the current rule set.</div>;
  return (
    <div className="space-y-2">
      {panel.flags.map((f) => (
        <div key={f.id + f.title} className="bg-panel border hairline rounded-lg p-4 flex gap-3 rise">
          <div className="flex flex-col items-center pt-0.5 shrink-0">
            <span className={`w-2 h-2 rounded-full ${sevBg[f.severity]}`} />
            <span className="num text-[10px] text-faint mt-1">{f.strength}/10</span>
          </div>
          <div>
            <div className={`text-[13.5px] font-medium ${sevText[f.severity]}`}>{f.title}</div>
            <p className="text-[12.5px] text-dim mt-1 leading-relaxed">{f.detail}</p>
          </div>
        </div>
      ))}
      <p className="text-[11px] text-faint pt-1">
        Strength is a diligence priority (1–10), not a probability of wrongdoing. Flags are screening signals computed from public filings — not findings, not accusations.
      </p>
    </div>
  );
}

// ---------- stress test ----------

const STRESS_ZERO: StressParams = { receivablesWritedownPct: 0, inventoryWritedownPct: 0, ppeHaircutPct: 0 };

export function StressTest({ data, basePanel }: { data: CompanyData; basePanel: Panel }) {
  const [params, setParams] = useState<StressParams>(STRESS_ZERO);
  const active = params.receivablesWritedownPct > 0 || params.inventoryWritedownPct > 0 || params.ppeHaircutPct > 0;
  const stressed = useMemo(
    () => (active ? computePanel(applyStress(data, params)) : basePanel),
    [data, params, active, basePanel]
  );

  const rows: { label: string; base: string; now: string; changed: boolean }[] = [];
  const z = (p: Panel) => (p.altman.score == null ? "—" : p.altman.score.toFixed(2) + (p.altman.zone ? ` (${p.altman.zone})` : ""));
  rows.push({ label: `Altman ${basePanel.altman.variant === "original" ? "Z" : "Z′"}`, base: z(basePanel), now: z(stressed), changed: z(basePanel) !== z(stressed) });
  for (const id of ["accruals", "ccr", "dso", "grossMargin"]) {
    const a = basePanel.metrics.find((m) => m.id === id)!;
    const s = stressed.metrics.find((m) => m.id === id)!;
    rows.push({ label: a.name, base: fmt(a.latest, a.unit), now: fmt(s.latest, s.unit), changed: fmt(a.latest, a.unit) !== fmt(s.latest, s.unit) });
  }
  rows.push({
    label: "Red flags",
    base: String(basePanel.flags.length),
    now: String(stressed.flags.length),
    changed: basePanel.flags.length !== stressed.flags.length,
  });

  const Slider = ({ label, field, value, disabled }: { label: string; field: keyof StressParams; value: number; disabled?: boolean }) => (
    <label className={`block ${disabled ? "opacity-40" : ""}`}>
      <div className="flex justify-between text-[12px] mb-1">
        <span className="text-dim">{label}</span>
        <span className="num text-ink">−{value}%</span>
      </div>
      <input
        type="range" min={0} max={50} step={1} value={value} disabled={disabled}
        onChange={(e) => setParams((p) => ({ ...p, [field]: Number(e.target.value) }))}
        className="w-full"
      />
    </label>
  );

  const latest = data.years.at(-1)!;
  return (
    <div className="bg-panel border hairline rounded-lg p-5 rise">
      <div className="grid sm:grid-cols-3 gap-5">
        <Slider label={`Write down receivables (${fmtUsd(latest.fields.receivables?.value ?? null)})`} field="receivablesWritedownPct" value={params.receivablesWritedownPct} disabled={!latest.fields.receivables} />
        <Slider label={`Write down inventory (${latest.fields.inventory ? fmtUsd(latest.fields.inventory.value) : "not reported"})`} field="inventoryWritedownPct" value={params.inventoryWritedownPct} disabled={!latest.fields.inventory} />
        <Slider label={`Haircut net PP&E / capitalized costs (${fmtUsd(latest.fields.ppeNet?.value ?? null)})`} field="ppeHaircutPct" value={params.ppeHaircutPct} disabled={!latest.fields.ppeNet} />
      </div>
      <table className="w-full text-[12.5px] mt-5">
        <thead>
          <tr className="text-faint text-left">
            <th className="font-medium py-1">Metric (FY{latest.fy})</th>
            <th className="font-medium py-1 text-right">As filed</th>
            <th className="font-medium py-1 text-right">Stressed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-t hairline">
              <td className="py-1.5 text-dim">{r.label}</td>
              <td className="py-1.5 text-right num">{r.base}</td>
              <td className={`py-1.5 text-right num ${r.changed ? "text-warn" : "text-faint"}`}>{r.now}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[11px] text-faint mt-3 leading-relaxed">
        The stress applies a hypothetical writedown to the latest filed balance sheet: the written-down asset, current assets, total assets, EBIT, net income and retained earnings all decrease by the same pre-tax amount (no tax shield assumed), then every score recomputes in the browser. The filed numbers are never altered — this is an explicit what-if.
      </p>
      {active && (
        <button onClick={() => setParams(STRESS_ZERO)} className="mt-2 text-[12px] num text-accent hover:underline">reset to as-filed</button>
      )}
    </div>
  );
}

export { MetricCard };
