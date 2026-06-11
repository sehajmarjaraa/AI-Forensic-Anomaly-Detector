// Shapes shared between the ingest output (committed JSON) and the engine.

export interface SourcedValue {
  value: number;
  tag: string;
  unit: string;
  start: string | null;
  end: string;
  fy: number;
  fp: string;
  form: string;
  filed: string;
  accession: string;
  source: string;
}

export type FieldName =
  | "revenue" | "receivables" | "cogs" | "grossProfit" | "sga" | "inventory"
  | "payables" | "currentAssets" | "ppeNet" | "ppeGross" | "depreciation"
  | "totalAssets" | "totalLiabilities" | "currentLiabilities" | "longTermDebt"
  | "retainedEarnings" | "netIncome" | "cfo" | "ebit";

export interface YearData {
  fy: number;
  end: string;
  fields: Record<FieldName, SourcedValue | null>;
  mdna: {
    text: string | null;
    extracted: boolean;
    truncated?: boolean;
    form: string;
    filed: string;
    source: string;
    note: string;
  } | null;
}

export interface CompanyData {
  schemaVersion: number;
  ticker: string;
  cik: string;
  name: string;
  sic?: string | null;
  sicDescription?: string | null;
  ingestedAt: string;
  sources: { fundamentals: string; submissions: string; userAgentPolicy: string };
  market: {
    provider: string | null;
    price: number | null;
    priceAsOf: string | null;
    currency: string | null;
    sharesOutstanding: number | null;
    sharesAsOf: string | null;
    sharesSource: string | null;
    marketCap: number | null;
    note: string | null;
  };
  restatements: {
    method: string;
    queriedAt: string;
    events: { filingDate: string; form: string; items: string; accession: string; url: string }[];
  };
  years: YearData[];
}

// ---------- engine output ----------

export interface MathItem {
  label: string;
  value: number | null;
  tag: string | null;
  end: string | null;
  filed: string | null;
  accession: string | null;
}

export interface SeriesPoint {
  fy: number;
  value: number | null;
}

export type Severity = "red" | "amber" | "green";

export interface Metric {
  id: string;
  name: string;
  unit: "ratio" | "days" | "pct" | "x" | "score" | "usd";
  formula: string;
  thresholdNote: string;
  series: SeriesPoint[];
  latest: number | null;
  latestFy: number | null;
  severity: Severity;
  note?: string;
  math: { fy: number; items: MathItem[] } | null;
}

export interface ScoreComponent {
  id: string;
  name: string;
  formula: string;
  value: number | null;
  weight: number;
  contribution: number | null;
  items: MathItem[];
}

export interface BeneishResult {
  fy: number | null;
  score: number | null;
  components: ScoreComponent[];
  series: SeriesPoint[];
  flagged: boolean | null;
  note: string;
}

export interface AltmanResult {
  fy: number | null;
  score: number | null;
  zone: "safe" | "grey" | "distress" | null;
  variant: "original" | "private-zprime";
  variantNote: string;
  components: ScoreComponent[];
  series: SeriesPoint[]; // Z' (book-equity) series — consistent across years
  seriesNote: string;
}

export interface RedFlag {
  id: string;
  severity: Severity;
  strength: number; // 1-10 diligence priority, not probability of fraud
  metricId: string;
  title: string;
  detail: string;
}

export interface ScreenScore {
  score: number; // 1-10 quantitative diligence priority (a screen, not a verdict)
  band: "clean" | "watch" | "elevated" | "high";
  note: string; // deterministic 30-second read from the filed numbers
}

export interface Panel {
  ticker: string;
  metrics: Metric[];
  beneish: BeneishResult;
  altman: AltmanResult;
  flags: RedFlag[];
  screen: ScreenScore; // deterministic composite — always present, no LLM needed
}

export interface StressParams {
  receivablesWritedownPct: number; // 0..100
  inventoryWritedownPct: number;   // 0..100
  ppeHaircutPct: number;           // 0..100 (haircut on net PP&E / capitalized costs)
}
