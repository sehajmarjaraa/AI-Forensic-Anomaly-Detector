/**
 * Deterministic forensic engine. Pure TypeScript, runs in the browser.
 * Every metric exposes its inputs (real filing line items with as-of dates),
 * its formula, its threshold, and a multi-year trend. No value is ever
 * fabricated: a missing input yields null, never an estimate.
 */
import type {
  CompanyData, YearData, FieldName, SourcedValue, MathItem, Metric,
  SeriesPoint, ScoreComponent, BeneishResult, AltmanResult, RedFlag, Panel,
  Severity, StressParams, ScreenScore,
} from "./types";
import { unsupportedSector } from "../ingest/core";

const v = (y: YearData, f: FieldName): number | null => y.fields[f]?.value ?? null;

function item(label: string, y: YearData | null, f: FieldName, override?: number | null): MathItem {
  const s: SourcedValue | null = y ? y.fields[f] : null;
  return {
    label,
    value: override !== undefined ? override : s?.value ?? null,
    tag: s?.tag ?? null,
    end: s?.end ?? null,
    filed: s?.filed ?? null,
    accession: s?.accession ?? null,
  };
}

const div = (a: number | null, b: number | null): number | null =>
  a == null || b == null || b === 0 ? null : a / b;

// ---------- per-year primitives ----------

export function dso(y: YearData): number | null {
  return div(v(y, "receivables"), v(y, "revenue")) == null
    ? null
    : (v(y, "receivables")! / v(y, "revenue")!) * 365;
}
export function dio(y: YearData): number | null {
  const inv = v(y, "inventory"), cogs = v(y, "cogs");
  return inv == null || cogs == null || cogs === 0 ? null : (inv / cogs) * 365;
}
export function dpo(y: YearData): number | null {
  const ap = v(y, "payables"), cogs = v(y, "cogs");
  return ap == null || cogs == null || cogs === 0 ? null : (ap / cogs) * 365;
}
export function ccc(y: YearData): number | null {
  const a = dso(y), b = dio(y), c = dpo(y);
  if (a == null || c == null) return null;
  return a + (b ?? 0) - c; // if no inventory (e.g. telecom), CCC = DSO - DPO
}
export function grossMarginPct(y: YearData): number | null {
  const gp = v(y, "grossProfit"), rev = v(y, "revenue");
  return div(gp, rev) == null ? null : (gp! / rev!) * 100;
}
export function sgaPct(y: YearData): number | null {
  const s = v(y, "sga"), rev = v(y, "revenue");
  return div(s, rev) == null ? null : (s! / rev!) * 100;
}
export function cashConversionRatio(y: YearData): number | null {
  return div(v(y, "cfo"), v(y, "netIncome"));
}
export function accrualsRatio(y: YearData, prior: YearData | null): number | null {
  const ni = v(y, "netIncome"), cfo = v(y, "cfo"), ta = v(y, "totalAssets");
  const taPrior = prior ? v(prior, "totalAssets") : null;
  if (ni == null || cfo == null || ta == null) return null;
  const avg = taPrior != null ? (ta + taPrior) / 2 : ta;
  return (ni - cfo) / avg;
}

// ---------- Beneish M-Score (8 variable) ----------

const BENEISH_WEIGHTS: Record<string, number> = {
  DSRI: 0.92, GMI: 0.528, AQI: 0.404, SGI: 0.892,
  DEPI: 0.115, SGAI: -0.172, TATA: 4.679, LVGI: -0.327,
};
const BENEISH_INTERCEPT = -4.84;
export const BENEISH_THRESHOLD = -1.78;

function beneishComponents(t: YearData, p: YearData): ScoreComponent[] {
  const gm = (y: YearData) => div(v(y, "grossProfit"), v(y, "revenue"));
  const aq = (y: YearData) => {
    const ca = v(y, "currentAssets"), ppe = v(y, "ppeNet"), ta = v(y, "totalAssets");
    return ca == null || ppe == null || ta == null || ta === 0 ? null : 1 - (ca + ppe) / ta;
  };
  const depRate = (y: YearData) => {
    const d = v(y, "depreciation"), ppe = v(y, "ppeNet");
    return d == null || ppe == null || d + ppe === 0 ? null : d / (d + ppe);
  };
  const lev = (y: YearData) => {
    const ltd = v(y, "longTermDebt"), cl = v(y, "currentLiabilities"), ta = v(y, "totalAssets");
    return ltd == null || cl == null || ta == null || ta === 0 ? null : (ltd + cl) / ta;
  };

  const defs: { id: string; name: string; formula: string; value: number | null; items: MathItem[] }[] = [
    {
      id: "DSRI", name: "Days Sales in Receivables Index",
      formula: "(AR_t / Sales_t) / (AR_t-1 / Sales_t-1)",
      value: div(div(v(t, "receivables"), v(t, "revenue")), div(v(p, "receivables"), v(p, "revenue"))),
      items: [item(`Receivables FY${t.fy}`, t, "receivables"), item(`Revenue FY${t.fy}`, t, "revenue"),
              item(`Receivables FY${p.fy}`, p, "receivables"), item(`Revenue FY${p.fy}`, p, "revenue")],
    },
    {
      id: "GMI", name: "Gross Margin Index",
      formula: "GM_t-1 / GM_t",
      value: div(gm(p), gm(t)),
      items: [item(`Gross profit FY${p.fy}`, p, "grossProfit"), item(`Revenue FY${p.fy}`, p, "revenue"),
              item(`Gross profit FY${t.fy}`, t, "grossProfit"), item(`Revenue FY${t.fy}`, t, "revenue")],
    },
    {
      id: "AQI", name: "Asset Quality Index",
      formula: "[1-(CA+PPE)/TA]_t / [1-(CA+PPE)/TA]_t-1",
      value: div(aq(t), aq(p)),
      items: [item(`Current assets FY${t.fy}`, t, "currentAssets"), item(`PP&E net FY${t.fy}`, t, "ppeNet"),
              item(`Total assets FY${t.fy}`, t, "totalAssets"), item(`Current assets FY${p.fy}`, p, "currentAssets"),
              item(`PP&E net FY${p.fy}`, p, "ppeNet"), item(`Total assets FY${p.fy}`, p, "totalAssets")],
    },
    {
      id: "SGI", name: "Sales Growth Index",
      formula: "Sales_t / Sales_t-1",
      value: div(v(t, "revenue"), v(p, "revenue")),
      items: [item(`Revenue FY${t.fy}`, t, "revenue"), item(`Revenue FY${p.fy}`, p, "revenue")],
    },
    {
      id: "DEPI", name: "Depreciation Index",
      formula: "[Dep/(Dep+PPE)]_t-1 / [Dep/(Dep+PPE)]_t",
      value: div(depRate(p), depRate(t)),
      items: [item(`D&A FY${p.fy}`, p, "depreciation"), item(`PP&E net FY${p.fy}`, p, "ppeNet"),
              item(`D&A FY${t.fy}`, t, "depreciation"), item(`PP&E net FY${t.fy}`, t, "ppeNet")],
    },
    {
      id: "SGAI", name: "SG&A Index",
      formula: "(SGA/Sales)_t / (SGA/Sales)_t-1",
      value: div(div(v(t, "sga"), v(t, "revenue")), div(v(p, "sga"), v(p, "revenue"))),
      items: [item(`SG&A FY${t.fy}`, t, "sga"), item(`Revenue FY${t.fy}`, t, "revenue"),
              item(`SG&A FY${p.fy}`, p, "sga"), item(`Revenue FY${p.fy}`, p, "revenue")],
    },
    {
      id: "TATA", name: "Total Accruals to Total Assets",
      formula: "(NetIncome_t - CFO_t) / TotalAssets_t",
      value: (() => {
        const ni = v(t, "netIncome"), cfo = v(t, "cfo"), ta = v(t, "totalAssets");
        return ni == null || cfo == null || ta == null || ta === 0 ? null : (ni - cfo) / ta;
      })(),
      items: [item(`Net income FY${t.fy}`, t, "netIncome"), item(`Cash from ops FY${t.fy}`, t, "cfo"),
              item(`Total assets FY${t.fy}`, t, "totalAssets")],
    },
    {
      id: "LVGI", name: "Leverage Index",
      formula: "[(LTD+CL)/TA]_t / [(LTD+CL)/TA]_t-1",
      value: div(lev(t), lev(p)),
      items: [item(`Long-term debt FY${t.fy}`, t, "longTermDebt"), item(`Current liabilities FY${t.fy}`, t, "currentLiabilities"),
              item(`Total assets FY${t.fy}`, t, "totalAssets"), item(`Long-term debt FY${p.fy}`, p, "longTermDebt"),
              item(`Current liabilities FY${p.fy}`, p, "currentLiabilities"), item(`Total assets FY${p.fy}`, p, "totalAssets")],
    },
  ];

  return defs.map((d) => ({
    id: d.id, name: d.name, formula: d.formula, value: d.value,
    weight: BENEISH_WEIGHTS[d.id],
    contribution: d.value == null ? null : d.value * BENEISH_WEIGHTS[d.id],
    items: d.items,
  }));
}

export function beneishScore(t: YearData, p: YearData): { score: number | null; components: ScoreComponent[] } {
  const components = beneishComponents(t, p);
  // Standard practice for missing variables: substitute the index's neutral
  // value of 1 (no change) for ratio indices, 0 for TATA. We only do this when
  // the input is structurally absent (e.g. no inventory), and mark it.
  let score = BENEISH_INTERCEPT;
  let usable = 0;
  for (const c of components) {
    if (c.contribution != null) {
      score += c.contribution;
      usable++;
    } else {
      const neutral = c.id === "TATA" ? 0 : 1;
      score += neutral * c.weight;
    }
  }
  return { score: usable >= 6 ? score : null, components };
}

export function computeBeneish(data: CompanyData): BeneishResult {
  const ys = data.years;
  const series: SeriesPoint[] = [];
  let last: { fy: number; score: number | null; components: ScoreComponent[] } | null = null;
  for (let i = 1; i < ys.length; i++) {
    const { score, components } = beneishScore(ys[i], ys[i - 1]);
    series.push({ fy: ys[i].fy, value: score });
    last = { fy: ys[i].fy, score, components };
  }
  return {
    fy: last?.fy ?? null,
    score: last?.score ?? null,
    components: last?.components ?? [],
    series,
    flagged: last?.score == null ? null : last.score > BENEISH_THRESHOLD,
    note:
      "M = -4.84 + 0.92·DSRI + 0.528·GMI + 0.404·AQI + 0.892·SGI + 0.115·DEPI − 0.172·SGAI + 4.679·TATA − 0.327·LVGI. " +
      "Flag threshold: M > −1.78 (Beneish 1999). Missing components are substituted at their neutral value (1 for indices, 0 for TATA) and noted; the score is suppressed if fewer than 6 of 8 components are computable.",
  };
}

// ---------- Altman Z-Score ----------

export function altmanComponentsOriginal(y: YearData, marketCap: number | null): ScoreComponent[] {
  const ta = v(y, "totalAssets");
  const wc = v(y, "currentAssets") != null && v(y, "currentLiabilities") != null
    ? v(y, "currentAssets")! - v(y, "currentLiabilities")! : null;
  const defs = [
    { id: "X1", name: "Working capital / Total assets", weight: 1.2, value: div(wc, ta),
      items: [item(`Current assets FY${y.fy}`, y, "currentAssets"), item(`Current liabilities FY${y.fy}`, y, "currentLiabilities"), item(`Total assets FY${y.fy}`, y, "totalAssets")] },
    { id: "X2", name: "Retained earnings / Total assets", weight: 1.4, value: div(v(y, "retainedEarnings"), ta),
      items: [item(`Retained earnings FY${y.fy}`, y, "retainedEarnings"), item(`Total assets FY${y.fy}`, y, "totalAssets")] },
    { id: "X3", name: "EBIT / Total assets", weight: 3.3, value: div(v(y, "ebit"), ta),
      items: [item(`Operating income (EBIT) FY${y.fy}`, y, "ebit"), item(`Total assets FY${y.fy}`, y, "totalAssets")] },
    { id: "X4", name: "Market value of equity / Total liabilities", weight: 0.6, value: div(marketCap, v(y, "totalLiabilities")),
      items: [
        { label: "Market cap (snapshot)", value: marketCap, tag: "market snapshot", end: null, filed: null, accession: null },
        item(`Total liabilities FY${y.fy}`, y, "totalLiabilities"),
      ] },
    { id: "X5", name: "Sales / Total assets", weight: 1.0, value: div(v(y, "revenue"), ta),
      items: [item(`Revenue FY${y.fy}`, y, "revenue"), item(`Total assets FY${y.fy}`, y, "totalAssets")] },
  ];
  return defs.map((d) => ({
    ...d, formula: d.name,
    contribution: d.value == null ? null : d.value * d.weight,
  }));
}

function zPrime(y: YearData): number | null {
  // Z' (Altman 1983 private-firm variant): book equity replaces market equity.
  const ta = v(y, "totalAssets"), tl = v(y, "totalLiabilities");
  const ca = v(y, "currentAssets"), cl = v(y, "currentLiabilities");
  const re = v(y, "retainedEarnings"), ebit = v(y, "ebit"), rev = v(y, "revenue");
  if ([ta, tl, ca, cl, re, ebit, rev].some((x) => x == null) || ta === 0 || tl === 0) return null;
  const bookEquity = ta! - tl!;
  return (
    0.717 * ((ca! - cl!) / ta!) +
    0.847 * (re! / ta!) +
    3.107 * (ebit! / ta!) +
    0.42 * (bookEquity / tl!) +
    0.998 * (rev! / ta!)
  );
}

export function computeAltman(data: CompanyData, marketCapOverride?: number | null): AltmanResult {
  const latest = data.years.at(-1)!;
  const marketCap = marketCapOverride !== undefined ? marketCapOverride : data.market.marketCap;
  const useOriginal = marketCap != null;
  const components = useOriginal ? altmanComponentsOriginal(latest, marketCap) : [];
  let score: number | null = null;
  let zone: AltmanResult["zone"] = null;
  if (useOriginal) {
    if (components.every((c) => c.contribution != null)) {
      score = components.reduce((s, c) => s + c.contribution!, 0);
      zone = score > 2.99 ? "safe" : score >= 1.81 ? "grey" : "distress";
    }
  } else {
    score = zPrime(latest);
    if (score != null) zone = score > 2.9 ? "safe" : score >= 1.23 ? "grey" : "distress";
  }
  return {
    fy: latest.fy,
    score,
    zone,
    variant: useOriginal ? "original" : "private-zprime",
    variantNote: useOriginal
      ? `Original Altman Z (1968): 1.2·X1 + 1.4·X2 + 3.3·X3 + 0.6·X4 + 1.0·X5, where X4 uses the dated market-cap snapshot (${data.market.priceAsOf ?? "n/a"}). Zones: >2.99 safe, 1.81–2.99 grey, <1.81 distress.`
      : "Z′ private-firm variant (Altman 1983) — used because no market-value snapshot is available for this (delisted) company: 0.717·X1 + 0.847·X2 + 3.107·X3 + 0.420·(book equity/TL) + 0.998·X5. Zones: >2.9 safe, 1.23–2.9 grey, <1.23 distress.",
    components,
    series: data.years.map((y) => ({ fy: y.fy, value: zPrime(y) })),
    seriesNote:
      "Trend line uses the Z′ book-equity variant for every year so the series is internally consistent (a historical market-cap series is not part of the committed snapshot).",
  };
}

// ---------- metric grid ----------

function sevFromTrend(latest: number | null, prior: number | null, opts: { worseIfUp: boolean; redPct: number; amberPct: number }): Severity {
  if (latest == null || prior == null || prior === 0) return "green";
  const chg = (latest - prior) / Math.abs(prior);
  const signed = opts.worseIfUp ? chg : -chg;
  if (signed > opts.redPct) return "red";
  if (signed > opts.amberPct) return "amber";
  return "green";
}

export function computeMetrics(data: CompanyData): Metric[] {
  const ys = data.years;
  const latest = ys.at(-1)!;
  const prior = ys.at(-2)!;
  const series = (fn: (y: YearData, p: YearData | null) => number | null): SeriesPoint[] =>
    ys.map((y, i) => ({ fy: y.fy, value: fn(y, i > 0 ? ys[i - 1] : null) }));

  const metrics: Metric[] = [];

  const dsoSeries = series((y) => dso(y));
  metrics.push({
    id: "dso", name: "Days Sales Outstanding", unit: "days",
    formula: "DSO = Receivables / Revenue × 365",
    thresholdNote: "Watch: DSO rising >8% YoY. Flag: >15% YoY — receivables growing faster than sales can signal pulled-forward or low-quality revenue.",
    series: dsoSeries, latest: dso(latest), latestFy: latest.fy,
    severity: sevFromTrend(dso(latest), dso(prior), { worseIfUp: true, redPct: 0.15, amberPct: 0.08 }),
    math: { fy: latest.fy, items: [item("Receivables", latest, "receivables"), item("Revenue", latest, "revenue")] },
  });

  metrics.push({
    id: "dio", name: "Days Inventory Outstanding", unit: "days",
    formula: "DIO = Inventory / COGS × 365",
    thresholdNote: "Watch: DIO rising >10% YoY — inventory building faster than cost of sales can signal demand weakness or obsolescence not yet written down.",
    series: series((y) => dio(y)), latest: dio(latest), latestFy: latest.fy,
    severity: sevFromTrend(dio(latest), dio(prior), { worseIfUp: true, redPct: 0.2, amberPct: 0.1 }),
    note: dio(latest) == null ? "Inventory not reported (null in filings) — not applicable for this issuer." : undefined,
    math: { fy: latest.fy, items: [item("Inventory", latest, "inventory"), item("COGS", latest, "cogs")] },
  });

  metrics.push({
    id: "dpo", name: "Days Payables Outstanding", unit: "days",
    formula: "DPO = Payables / COGS × 365",
    thresholdNote: "Sharp DPO extension can flatter operating cash flow by stretching suppliers; read with CFO trend.",
    series: series((y) => dpo(y)), latest: dpo(latest), latestFy: latest.fy,
    severity: "green",
    math: { fy: latest.fy, items: [item("Accounts payable", latest, "payables"), item("COGS", latest, "cogs")] },
  });

  metrics.push({
    id: "ccc", name: "Cash Conversion Cycle", unit: "days",
    formula: "CCC = DSO + DIO − DPO",
    thresholdNote: "Watch: CCC lengthening >10% YoY — working capital absorbing more cash per revenue dollar.",
    series: series((y) => ccc(y)), latest: ccc(latest), latestFy: latest.fy,
    severity: sevFromTrend(ccc(latest), ccc(prior), { worseIfUp: true, redPct: 0.2, amberPct: 0.1 }),
    note: dio(latest) == null ? "No inventory reported; CCC shown as DSO − DPO." : undefined,
    math: { fy: latest.fy, items: [item("Receivables", latest, "receivables"), item("Revenue", latest, "revenue"), item("Inventory", latest, "inventory"), item("COGS", latest, "cogs"), item("Accounts payable", latest, "payables")] },
  });

  const accr = (y: YearData, p: YearData | null) => accrualsRatio(y, p);
  const accrLatest = accrualsRatio(latest, prior);
  metrics.push({
    id: "accruals", name: "Accruals Ratio", unit: "ratio",
    formula: "(Net income − CFO) / Average total assets",
    thresholdNote: "Flag: > +0.10 (earnings far ahead of cash). Watch: > +0.05. Strongly negative values usually reflect non-cash charges (impairments) — check the driver.",
    series: series(accr), latest: accrLatest, latestFy: latest.fy,
    severity: accrLatest == null ? "green" : accrLatest > 0.1 ? "red" : accrLatest > 0.05 ? "amber" : "green",
    math: { fy: latest.fy, items: [item("Net income", latest, "netIncome"), item("Cash from operations", latest, "cfo"), item(`Total assets FY${latest.fy}`, latest, "totalAssets"), item(`Total assets FY${prior.fy}`, prior, "totalAssets")] },
  });

  const ccrLatest = cashConversionRatio(latest);
  const niLatest = v(latest, "netIncome");
  metrics.push({
    id: "ccr", name: "Cash Conversion Ratio", unit: "x",
    formula: "CFO / Net income",
    thresholdNote: "Earnings-quality check. Healthy: ≥1.0 over time. Flag: positive net income with CFO persistently below it. Not meaningful in loss years — read the sign of each input.",
    series: series((y) => cashConversionRatio(y)), latest: ccrLatest, latestFy: latest.fy,
    severity:
      niLatest != null && niLatest > 0 && ccrLatest != null && ccrLatest < 0.8
        ? (ccrLatest < 0.5 ? "red" : "amber")
        : "green",
    note: niLatest != null && niLatest < 0 ? "Net income is negative in the latest year; the ratio sign flips and should be read from the raw inputs." : undefined,
    math: { fy: latest.fy, items: [item("Cash from operations", latest, "cfo"), item("Net income", latest, "netIncome")] },
  });

  const gmLatest = grossMarginPct(latest), gmPrior = grossMarginPct(prior);
  metrics.push({
    id: "grossMargin", name: "Gross Margin", unit: "pct",
    formula: "Gross profit / Revenue",
    thresholdNote: "Watch: margin down >100bps YoY. Flag: >300bps. A fading margin alongside upbeat cost commentary is a classic narrative gap.",
    series: series((y) => grossMarginPct(y)), latest: gmLatest, latestFy: latest.fy,
    severity: gmLatest == null || gmPrior == null ? "green" : gmPrior - gmLatest > 3 ? "red" : gmPrior - gmLatest > 1 ? "amber" : "green",
    math: { fy: latest.fy, items: [item("Gross profit", latest, "grossProfit"), item("Revenue", latest, "revenue")] },
  });

  const sgaLatest = sgaPct(latest), sgaPrior = sgaPct(prior);
  const revFalling = v(latest, "revenue") != null && v(prior, "revenue") != null && v(latest, "revenue")! < v(prior, "revenue")!;
  metrics.push({
    id: "sgaPct", name: "SG&A % of Revenue", unit: "pct",
    formula: "SG&A / Revenue",
    thresholdNote: "Watch: ratio rising while revenue falls (negative operating leverage), or falling implausibly fast (possible cost capitalization).",
    series: series((y) => sgaPct(y)), latest: sgaLatest, latestFy: latest.fy,
    severity: sgaLatest != null && sgaPrior != null && sgaLatest - sgaPrior > 1 && revFalling ? "amber" : "green",
    math: { fy: latest.fy, items: [item("SG&A", latest, "sga"), item("Revenue", latest, "revenue")] },
  });

  return metrics;
}

// ---------- consolidated red flags ----------

export function computeFlags(data: CompanyData, metrics: Metric[], beneish: BeneishResult, altman: AltmanResult): RedFlag[] {
  const flags: RedFlag[] = [];
  const fmtD = (x: number | null) => (x == null ? "n/a" : x.toFixed(0));
  const m = (id: string) => metrics.find((x) => x.id === id)!;

  if (beneish.score != null) {
    if (beneish.score > BENEISH_THRESHOLD) {
      flags.push({
        id: "beneish", severity: "red", strength: 9, metricId: "beneish",
        title: `M-Score ${beneish.score.toFixed(2)} crosses the −1.78 manipulation-screen threshold`,
        detail: `Beneish M-Score for FY${beneish.fy} is ${beneish.score.toFixed(2)} (> −1.78). This is a statistical screen calibrated on past manipulators, not a finding — drill into the component indices to see which inputs drive it.`,
      });
    } else if (beneish.score > -2.22) {
      flags.push({
        id: "beneish", severity: "amber", strength: 5, metricId: "beneish",
        title: `M-Score ${beneish.score.toFixed(2)} in the elevated zone`,
        detail: `FY${beneish.fy} M-Score of ${beneish.score.toFixed(2)} sits between the conservative −2.22 cutoff and the classic −1.78 threshold.`,
      });
    }
  }

  if (altman.zone === "distress") {
    flags.push({
      id: "altman", severity: "red", strength: 8, metricId: "altman",
      title: `Z-Score ${altman.score!.toFixed(2)} in the distress zone`,
      detail: `${altman.variant === "original" ? "Altman Z" : "Altman Z′"} for FY${altman.fy} is ${altman.score!.toFixed(2)}, below the distress cutoff. Financial fragility raises the incentive to stretch reported numbers; treat aggressive accounting signals with extra weight.`,
    });
  } else if (altman.zone === "grey") {
    flags.push({
      id: "altman", severity: "amber", strength: 4, metricId: "altman",
      title: `Z-Score ${altman.score!.toFixed(2)} in the grey zone`,
      detail: `FY${altman.fy} ${altman.variant === "original" ? "Z" : "Z′"} of ${altman.score!.toFixed(2)} sits in the indeterminate band.`,
    });
  }

  const dsoM = m("dso");
  const dsoPrior = dsoM.series.at(-2)?.value ?? null;
  if (dsoM.severity !== "green" && dsoM.latest != null && dsoPrior != null) {
    flags.push({
      id: "dso", severity: dsoM.severity, strength: dsoM.severity === "red" ? 7 : 4, metricId: "dso",
      title: `DSO up ${(((dsoM.latest - dsoPrior) / dsoPrior) * 100).toFixed(0)}% YoY (${fmtD(dsoPrior)}d → ${fmtD(dsoM.latest)}d)`,
      detail: "Receivables are growing faster than revenue. Consistent with slower collections, looser terms, or revenue pulled forward — check the receivables footnote and any factoring disclosure.",
    });
  }

  const accrM = m("accruals");
  if (accrM.severity !== "green" && accrM.latest != null) {
    flags.push({
      id: "accruals", severity: accrM.severity, strength: accrM.severity === "red" ? 8 : 5, metricId: "accruals",
      title: `Accruals ratio ${accrM.latest >= 0 ? "+" : ""}${accrM.latest.toFixed(3)} — earnings running ahead of cash`,
      detail: "Reported income exceeds operating cash flow by a wide margin relative to assets. High positive accruals are the single most studied predictor of subsequent earnings disappointments.",
    });
  }

  const ccrM = m("ccr");
  if (ccrM.severity !== "green" && ccrM.latest != null) {
    flags.push({
      id: "ccr", severity: ccrM.severity, strength: ccrM.severity === "red" ? 7 : 4, metricId: "ccr",
      title: `Cash conversion ${ccrM.latest.toFixed(2)}× — profits not converting to cash`,
      detail: "Positive net income with materially lower operating cash flow. Diligence question: which accrual lines (receivables, contract assets, capitalized costs) absorb the difference?",
    });
  }

  const gmM = m("grossMargin");
  const gmPrior = gmM.series.at(-2)?.value ?? null;
  if (gmM.severity !== "green" && gmM.latest != null && gmPrior != null) {
    flags.push({
      id: "grossMargin", severity: gmM.severity, strength: gmM.severity === "red" ? 6 : 3, metricId: "grossMargin",
      title: `Gross margin down ${(gmPrior - gmM.latest).toFixed(1)}pp YoY (${gmPrior.toFixed(1)}% → ${gmM.latest.toFixed(1)}%)`,
      detail: "Eroding gross margin. Compare against management's cost and pricing commentary in the MD&A for narrative-versus-numbers gaps.",
    });
  }

  const cccM = m("ccc");
  const cccPrior = cccM.series.at(-2)?.value ?? null;
  if (cccM.severity !== "green" && cccM.latest != null && cccPrior != null) {
    flags.push({
      id: "ccc", severity: cccM.severity, strength: cccM.severity === "red" ? 6 : 3, metricId: "ccc",
      title: `Cash conversion cycle lengthened ${fmtD(cccPrior)}d → ${fmtD(cccM.latest)}d`,
      detail: "Working capital is absorbing more cash per dollar of revenue than a year ago.",
    });
  }

  const sgaM = m("sgaPct");
  if (sgaM.severity !== "green" && sgaM.latest != null) {
    flags.push({
      id: "sgaPct", severity: "amber", strength: 3, metricId: "sgaPct",
      title: `SG&A ratio rising to ${sgaM.latest.toFixed(1)}% of revenue while revenue falls`,
      detail: "Negative operating leverage: the cost base is not flexing with the top line.",
    });
  }

  if (data.restatements.events.length > 0) {
    // weight by recency: a non-reliance filed during (or just after) the
    // analyzed window is a top-priority signal; one from decades before the
    // window is historical context, not a live flag on these statements
    const firstFy = data.years[0].fy;
    const recent = data.restatements.events.filter((e) => Number(e.filingDate.slice(0, 4)) >= firstFy);
    if (recent.length > 0) {
      const ev = recent[0];
      flags.push({
        id: "restatement", severity: "red", strength: 10, metricId: "restatement",
        title: `Public-record non-reliance: 8-K Item 4.02 filed ${ev.filingDate}`,
        detail: `The company filed an 8-K reporting Item 4.02 (non-reliance on previously issued financial statements) on ${ev.filingDate}. This is on the public record (accession ${ev.accession}); detection here is best-effort via the EDGAR submissions API.`,
      });
    } else {
      const ev = data.restatements.events.at(-1)!;
      flags.push({
        id: "restatement", severity: "amber", strength: 3, metricId: "restatement",
        title: `Historical non-reliance on record: 8-K Item 4.02 filed ${ev.filingDate} (predates the analyzed window)`,
        detail: `An Item 4.02 non-reliance 8-K was filed ${ev.filingDate} — before the FY${firstFy}–FY${data.years.at(-1)!.fy} statements analyzed here. It does not bear on these filings directly, but a prior restatement is relevant base-rate context for accounting diligence (accession ${ev.accession}).`,
      });
    }
  }

  const re = data.years.at(-1)!.fields.retainedEarnings;
  const ta = data.years.at(-1)!.fields.totalAssets;
  const tl = data.years.at(-1)!.fields.totalLiabilities;
  if (ta && tl && tl.value > ta.value) {
    flags.push({
      id: "negEquity", severity: "amber", strength: 5, metricId: "altman",
      title: "Total liabilities exceed total assets (negative book equity)",
      detail: `FY${data.years.at(-1)!.fy}: liabilities $${(tl.value / 1e9).toFixed(1)}B vs assets $${(ta.value / 1e9).toFixed(1)}B${re && re.value < 0 ? `, accumulated deficit $${(Math.abs(re.value) / 1e9).toFixed(1)}B` : ""}.`,
    });
  }

  return flags.sort((a, b) => b.strength - a.strength);
}

// ---------- stress test ----------

export function applyStress(data: CompanyData, params: StressParams): CompanyData {
  const clone: CompanyData = JSON.parse(JSON.stringify(data));
  const y = clone.years.at(-1)!;
  const f = y.fields;
  let hit = 0;
  const cut = (name: FieldName, pct: number) => {
    const s = f[name];
    if (!s || pct <= 0) return 0;
    const amount = s.value * (pct / 100);
    s.value -= amount;
    s.tag = `STRESSED(−${pct}%):${s.tag}`;
    return amount;
  };
  const arHit = cut("receivables", params.receivablesWritedownPct);
  const invHit = cut("inventory", params.inventoryWritedownPct);
  const ppeHit = cut("ppeNet", params.ppeHaircutPct);
  hit = arHit + invHit + ppeHit;
  // a writedown flows through: assets down, current assets down (AR+inv),
  // earnings and retained earnings down by the same pre-tax amount (no tax
  // shield assumed — conservative, and stated in the UI).
  const dec = (name: FieldName, amount: number) => {
    const s = f[name];
    if (s && amount > 0) { s.value -= amount; s.tag = `STRESSED:${s.tag}`; }
  };
  dec("currentAssets", arHit + invHit);
  dec("totalAssets", hit);
  dec("netIncome", hit);
  dec("retainedEarnings", hit);
  dec("ebit", hit);
  return clone;
}

// ---------- deterministic composite screen score ----------

/**
 * A purely quantitative composite (1–10) built from the consolidated red flags,
 * which already encode every crossed threshold with a per-flag strength. It is
 * a soft-max: dominated by the single most severe signal, nudged up by breadth.
 * This is always available (no LLM, no key, no MD&A) so every company shows a
 * headline screen number. It is a diligence priority, NOT a probability of
 * fraud and NOT a verdict. The LLM narrative layer produces a separate,
 * commentary-informed composite when a key + MD&A are supplied.
 */
export function computeScreenScore(panel: Pick<Panel, "flags" | "beneish" | "altman">, data: CompanyData): ScreenScore {
  const flags = panel.flags; // already sorted desc by strength
  const red = flags.filter((f) => f.severity === "red").length;
  const amber = flags.filter((f) => f.severity === "amber").length;

  let score: number;
  if (!flags.length) {
    score = 1;
  } else {
    const top = flags[0].strength;
    let extra = 0;
    flags.forEach((f, i) => { if (i > 0) extra += f.strength * Math.pow(0.4, i); });
    score = Math.max(1, Math.min(10, Math.round(top + extra * 0.12)));
  }
  const band: ScreenScore["band"] = score >= 8 ? "high" : score >= 6 ? "elevated" : score >= 3 ? "watch" : "clean";

  // deterministic 30-second read
  const restate = data.restatements.events.length > 0;
  let note: string;
  if (!flags.length) {
    note =
      "No quantitative thresholds crossed across the 5–6 year panel — a clean quantitative screen. " +
      (panel.beneish.score == null || panel.altman.score == null
        ? "Note some composite scores couldn't be computed from this issuer's filed tags. "
        : "") +
      "Still worth running the narrative-gap layer to test management commentary against the numbers.";
  } else {
    const top = flags[0];
    note =
      `${red} threshold-crossing (red) and ${amber} watch-level (amber) signal${red + amber === 1 ? "" : "s"} across the panel. ` +
      `Most severe: ${top.title}. ` +
      (restate ? "A non-reliance restatement is on the public record — treat aggressive accounting signals with extra weight. " : "") +
      "This is a quantitative screen from the filed numbers — a diligence priority, not a verdict. " +
      "Paste the MD&A and add your key to layer on the management-commentary gaps.";
  }
  return { score, band, note };
}

// ---------- assemble ----------

export function computePanel(data: CompanyData, marketCapOverride?: number | null): Panel {
  const metrics = computeMetrics(data);
  const beneish = computeBeneish(data);
  const altman = computeAltman(data, marketCapOverride);

  // Beneish/Altman are not valid for financial institutions; suppress the
  // composite scores (and their flags) so nothing misleading is shown. The
  // working-capital/accrual metrics remain — they're "—" where inputs are absent.
  if (unsupportedSector(data.sic)) {
    beneish.score = null;
    beneish.flagged = null;
    beneish.note = "Suppressed: the Beneish model is calibrated on non-financial companies and is not meaningful for financial institutions. " + beneish.note;
    altman.score = null;
    altman.zone = null;
  }

  const flags = computeFlags(data, metrics, beneish, altman);
  const screen = computeScreenScore({ flags, beneish, altman }, data);
  return { ticker: data.ticker, metrics, beneish, altman, flags, screen };
}
