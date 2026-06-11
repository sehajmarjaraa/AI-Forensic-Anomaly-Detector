/**
 * Shared, pure ingest transforms — no fetch, no fs, no Node/DOM APIs.
 *
 * Used by BOTH the committed Node pipeline (scripts/ingest.ts) and the live
 * in-browser screen (src/ingest/browserIngest.ts) so the panel math is
 * byte-for-byte identical no matter where the data is built.
 */
import type { SourcedValue, FieldName, YearData } from "../engine/types";

// concept -> ordered candidate us-gaap tags (first match wins per year)
export const CONCEPTS: Record<string, string[]> = {
  revenue: [
    "RevenueFromContractWithCustomerExcludingAssessedTax",
    "Revenues",
    "RevenueFromContractWithCustomerIncludingAssessedTax",
    "SalesRevenueNet",
    "SalesRevenueGoodsNet",
  ],
  receivables: [
    "AccountsReceivableNetCurrent",
    "ReceivablesNetCurrent",
    "AccountsNotesAndLoansReceivableNetCurrent",
  ],
  cogs: [
    "CostOfRevenue",
    "CostOfGoodsAndServicesSold",
    "CostOfGoodsSold",
    "CostOfServices",
    // D&A-excluding variants (telecoms/utilities) — lower priority, still a
    // valid cost-of-revenue proxy when no all-in COGS line is filed
    "CostOfGoodsAndServicesSoldExcludingDepreciationDepletionAndAmortization",
    "CostOfServicesExcludingDepreciationDepletionAndAmortization",
    "CostOfGoodsSoldExcludingDepreciationDepletionAndAmortization",
  ],
  grossProfit: ["GrossProfit"],
  sga: [
    "SellingGeneralAndAdministrativeExpense",
    "GeneralAndAdministrativeExpense",
    "SellingAndMarketingExpense",
  ],
  inventory: ["InventoryNet", "InventoryFinishedGoodsNetOfReserves"],
  payables: ["AccountsPayableCurrent", "AccountsPayableAndAccruedLiabilitiesCurrent"],
  currentAssets: ["AssetsCurrent"],
  ppeNet: [
    "PropertyPlantAndEquipmentNet",
    "PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization",
  ],
  ppeGross: ["PropertyPlantAndEquipmentGross"],
  depreciation: [
    "DepreciationDepletionAndAmortization",
    "DepreciationAmortizationAndAccretionNet",
    "DepreciationAndAmortization",
    "Depreciation",
  ],
  totalAssets: ["Assets"],
  totalLiabilities: ["Liabilities"],
  currentLiabilities: ["LiabilitiesCurrent"],
  longTermDebt: ["LongTermDebtNoncurrent", "LongTermDebt", "LongTermDebtAndCapitalLeaseObligations"],
  retainedEarnings: ["RetainedEarningsAccumulatedDeficit"],
  netIncome: ["NetIncomeLoss", "ProfitLoss"],
  cfo: [
    "NetCashProvidedByUsedInOperatingActivities",
    "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
  ],
  ebit: ["OperatingIncomeLoss"],
  // helper inputs for derived total liabilities (dropped from output)
  liabilitiesAndEquity: ["LiabilitiesAndStockholdersEquity"],
  equity: [
    "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
    "StockholdersEquity",
  ],
  // helper inputs for derived EBIT when OperatingIncomeLoss isn't filed
  // (oil/pharma/telecom often report only pretax income): EBIT = pretax + interest
  pretaxIncome: [
    "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
    "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
  ],
  interestExpense: ["InterestExpense", "InterestAndDebtExpense", "InterestExpenseNonoperating"],
};

// instant (balance-sheet) vs duration (flow) concepts
export const INSTANT = new Set([
  "receivables", "inventory", "payables", "currentAssets", "ppeNet", "ppeGross",
  "totalAssets", "totalLiabilities", "currentLiabilities", "longTermDebt", "retainedEarnings",
  "liabilitiesAndEquity", "equity",
]);

export interface Filing {
  form: string;
  accession: string;
  primaryDocument: string;
  filingDate: string;
  reportDate: string;
  items: string;
}

type Gaap = Record<string, { units?: Record<string, any[]> }>;

/** Annual (FY, full-year) entries for a us-gaap tag from 10-K filings. */
export function annualEntries(gaap: Gaap, tag: string, instant: boolean): any[] {
  const node = gaap[tag];
  if (!node) return [];
  const units = node.units ?? {};
  const usd: any[] = units.USD ?? units["USD/shares"] ?? [];
  return usd.filter((e: any) => {
    if (!/^10-K(\/A)?$/.test(e.form ?? "")) return false;
    if (e.fp !== "FY") return false;
    if (!instant) {
      if (!e.start) return false;
      const days = (Date.parse(e.end) - Date.parse(e.start)) / 86400000;
      if (days < 330 || days > 400) return false; // full-year durations only
    }
    return true;
  });
}

/** Fiscal-year ends anchored on full-year income durations ∩ balance-sheet dates. */
export function pickYearEnds(gaap: Gaap, years: number, toFy?: number): string[] {
  const flowEnds = new Set(
    CONCEPTS.netIncome.flatMap((t) => annualEntries(gaap, t, false)).map((e: any) => e.end)
  );
  const assetEnds = new Set(annualEntries(gaap, "Assets", true).map((e: any) => e.end));
  let ends = [...flowEnds].filter((e) => assetEnds.has(e)).sort();
  if (toFy) ends = ends.filter((e) => Number(e.slice(0, 4)) <= toFy + 1);
  return ends.slice(-years);
}

/** Build the per-year field maps (with explicit DERIVED: fallbacks). */
export function buildYears(gaap: Gaap, factsUrl: string, ends: string[]): YearData[] {
  const years: YearData[] = ends.map((end) => {
    const fields = {} as Record<string, SourcedValue | null>;
    for (const [concept, tags] of Object.entries(CONCEPTS)) {
      let chosen: SourcedValue | null = null;
      for (const tag of tags) {
        const matches = annualEntries(gaap, tag, INSTANT.has(concept)).filter((e: any) => e.end === end);
        if (matches.length) {
          // most recently filed value wins (amended/restated supersede)
          const e = matches.sort((a: any, b: any) => (a.filed < b.filed ? -1 : 1)).at(-1)!;
          chosen = {
            value: e.val, tag, unit: "USD", start: e.start ?? null, end: e.end,
            fy: e.fy, fp: e.fp, form: e.form, filed: e.filed, accession: e.accn, source: factsUrl,
          };
          break;
        }
      }
      fields[concept] = chosen;
    }
    // label by calendar year of the fiscal-year end (XBRL "fy" mislabels late/amended)
    return { fy: Number(end.slice(0, 4)), end, fields: fields as YearData["fields"], mdna: null };
  });

  for (const y of years) {
    const f = y.fields as Record<string, SourcedValue | null>;
    if (!f.grossProfit && f.revenue && f.cogs) {
      f.grossProfit = { ...f.revenue, value: f.revenue.value - f.cogs.value, tag: "DERIVED:Revenue-CostOfRevenue" };
    }
    if (!f.totalLiabilities && f.liabilitiesAndEquity && f.equity) {
      f.totalLiabilities = {
        ...f.liabilitiesAndEquity,
        value: f.liabilitiesAndEquity.value - f.equity.value,
        tag: "DERIVED:LiabilitiesAndStockholdersEquity-StockholdersEquity",
      };
    }
    // EBIT fallback = pretax income + interest expense (standard Altman proxy)
    if (!f.ebit && f.pretaxIncome) {
      const interest = f.interestExpense?.value ?? 0;
      f.ebit = {
        ...f.pretaxIncome,
        value: f.pretaxIncome.value + interest,
        tag: f.interestExpense
          ? "DERIVED:PretaxIncome+InterestExpense"
          : "DERIVED:PretaxIncome(no interest tag filed)",
      };
    }
    delete f.liabilitiesAndEquity;
    delete f.equity;
    delete f.pretaxIncome;
    delete f.interestExpense;
  }
  return years;
}

/** Best-effort restatement scan: 8-Ks whose item list includes Item 4.02. */
export function scanRestatements(filings: Filing[], cik10: string) {
  return filings
    .filter((f) => f.form.startsWith("8-K") && f.items.split(",").map((s) => s.trim()).includes("4.02"))
    .map((f) => ({
      filingDate: f.filingDate,
      form: f.form,
      items: f.items,
      accession: f.accession,
      url: `https://www.sec.gov/Archives/edgar/data/${Number(cik10)}/${f.accession.replace(/-/g, "")}/${f.primaryDocument}`,
    }));
}

/** Latest reported shares outstanding (dei), for the market-cap term. */
export function pickShares(dei: Gaap, factsUrl: string): SourcedValue | null {
  const node = dei.EntityCommonStockSharesOutstanding;
  if (!node?.units?.shares) return null;
  const e = [...node.units.shares].sort((a: any, b: any) => (a.end < b.end ? -1 : 1)).at(-1);
  return {
    value: e.val, tag: "dei:EntityCommonStockSharesOutstanding", unit: "shares",
    start: null, end: e.end, fy: e.fy, fp: e.fp, form: e.form, filed: e.filed,
    accession: e.accn, source: factsUrl,
  };
}

/**
 * Beneish and Altman are calibrated on non-financial operating companies and
 * assume a classified balance sheet. Banks, insurers, broker-dealers and real-
 * estate/holding companies (SIC 6000–6799) don't present one, so the scores and
 * working-capital ratios are not meaningful. Flag them so the UI can say so.
 */
export function unsupportedSector(sic: string | null | undefined): { label: string } | null {
  if (!sic) return null;
  const n = Number(sic);
  if (!Number.isFinite(n)) return null;
  if (n >= 6000 && n <= 6499) return { label: "a bank, insurer or other financial institution" };
  if (n >= 6500 && n <= 6799) return { label: "a real-estate, holding or investment company" };
  return null;
}

/** Normalize already-plain text (curly quotes, whitespace) before extraction. */
export function normalizePlainText(text: string): string {
  return text
    .replace(/’/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Best-effort Item 7 (MD&A) extraction from a 10-K's plain text. Collects every
 * "Item 7 ... Management's Discussion" heading (TOC rows, repeated page headers,
 * cross-references and the real section all match) and keeps the candidate
 * whose opening scores highest on MD&A keyword density. Returns null when no
 * candidate is convincing (some issuers restructure their 10-K).
 */
export function extractItem7(text: string): string | null {
  // apostrophes can render with surrounding whitespace ("Management ' s")
  const startRe = /item\s*7\s*[.:—–-]?\s*management\s*'?\s*s?\s+discussion/gi;
  const starts: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = startRe.exec(text))) starts.push(m.index);
  if (!starts.length) return null;
  const endRe = /item\s*7A\s*[.:—–-]?\s*quantitative|item\s*8\s*[.:—–-]?\s*financial\s+statements/gi;
  const KEYWORDS = [
    /compared (?:to|with)/gi, /net sales/gi, /revenue/gi, /overview/gi,
    /results of operations/gi, /liquidity and capital resources/gi,
    /increase[d]?/gi, /decrease[d]?/gi, /fiscal/gi, /operating (?:income|expenses)/gi,
  ];
  const viable: { body: string; score: number; isPageHeader: boolean }[] = [];
  for (const start of starts) {
    const rest = text.slice(start);
    // a TOC row has the next item heading almost immediately — skip it
    endRe.lastIndex = 0;
    const tocCheck = endRe.exec(rest);
    if (tocCheck && tocCheck.index < 600) continue;
    // cross-references to "Item 7A"/"Item 8" appear inside MD&A intro text;
    // a real MD&A body is far longer than 3000 chars
    endRe.lastIndex = 3000;
    const endM = endRe.exec(rest);
    const body = endM ? rest.slice(0, endM.index) : rest.slice(0, 80000);
    if (body.length < 3000) continue;
    const head = body.slice(0, 6000);
    let score = KEYWORDS.reduce((s, re) => s + (head.match(re)?.length ?? 0), 0);
    // the genuine section almost always opens with discussion language
    if (/following (is a |discussion|section)|management's discussion and analysis (of financial condition and results of operations )?(\(|is |provides|should be read)/i.test(body.slice(0, 400))) {
      score += 25;
    }
    if (score < 5) continue;
    // "(Continued)" right after the heading marks a repeated page header
    const isPageHeader = /\(continued\)/i.test(body.slice(0, 150));
    viable.push({ body, score, isPageHeader });
  }
  if (!viable.length) return null;
  // some filers (e.g. Ford) repeat the Item 7 heading on every page — when ALL
  // viable candidates are page headers, the longest body covers the most of
  // the section; otherwise keep the keyword-score winner
  if (viable.every((v) => v.isPageHeader)) {
    return viable.reduce((a, b) => (b.body.length > a.body.length ? b : a)).body;
  }
  const real = viable.filter((v) => !v.isPageHeader);
  return real.reduce((a, b) => (b.score > a.score || (b.score === a.score && b.body.length > a.body.length) ? b : a)).body;
}

export const RESTATEMENT_METHOD =
  "Best-effort scan of the EDGAR submissions API for 8-K filings whose item list includes Item 4.02 (non-reliance on previously issued financial statements). This can miss restatements disclosed by other means and is NOT a definitive restatement history.";
