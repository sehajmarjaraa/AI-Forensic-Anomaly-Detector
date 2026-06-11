/**
 * forensic-flags ingest pipeline.
 *
 * Pulls real, dated fundamentals from SEC EDGAR XBRL companyfacts, MD&A (Item 7)
 * text from each year's 10-K, a market snapshot from a free provider, and
 * best-effort restatement history (8-K Item 4.02) from the EDGAR submissions API.
 *
 * Usage:
 *   npm run ingest -- --ticker LUMN
 *   npm run ingest -- --ticker TUP --years 6 --to-fy 2022
 *
 * Config:
 *   SEC_USER_AGENT  (or --user-agent) — REQUIRED by SEC fair-access policy:
 *                   "Your Name your.email@example.com"
 *   MARKET_PROVIDER — "yahoo" (default, no key) | "finnhub" (needs FINNHUB_KEY)
 *
 * INTEGRITY RULE: this script never fabricates a number. If a source is
 * unreachable or a tag is absent, the field is written as null with a note.
 */

import { writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { SourcedValue } from "../src/engine/types";
import {
  buildYears, pickYearEnds, pickShares, scanRestatements, extractItem7,
  RESTATEMENT_METHOD, type Filing,
} from "../src/ingest/core";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ---------- CLI ----------
const args = process.argv.slice(2);
function arg(name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}
const TICKER = (arg("ticker") ?? "").toUpperCase();
const CIK_ARG = arg("cik"); // for delisted companies absent from company_tickers.json
if (!TICKER) {
  console.error("Usage: npm run ingest -- --ticker LUMN [--cik 1008654] [--years 6] [--to-fy 2022]");
  process.exit(1);
}
const YEARS = Number(arg("years") ?? 6);
const TO_FY = arg("to-fy") ? Number(arg("to-fy")) : undefined; // cap fiscal years (historical cases)
const USER_AGENT =
  arg("user-agent") ??
  process.env.SEC_USER_AGENT ??
  "forensic-flags-portfolio owner@example.com";

// ---------- polite fetch (~10 req/s max; we run far below that) ----------
let lastReq = 0;
async function politeFetch(url: string, init?: RequestInit): Promise<Response> {
  const wait = 150 - (Date.now() - lastReq);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastReq = Date.now();
  return fetch(url, {
    ...init,
    headers: { "User-Agent": USER_AGENT, "Accept-Encoding": "gzip", ...init?.headers },
  });
}
async function getJSON(url: string): Promise<any> {
  const r = await politeFetch(url);
  if (!r.ok) throw new Error(`${r.status} ${r.statusText} for ${url}`);
  return r.json();
}

async function main() {
  console.log(`[ingest] ${TICKER} — User-Agent: ${USER_AGENT}`);

  // 1. ticker -> CIK (or explicit --cik for delisted companies)
  let cik10: string;
  let name: string;
  if (CIK_ARG) {
    cik10 = String(Number(CIK_ARG)).padStart(10, "0");
    name = `CIK ${cik10}`; // refined from submissions below
  } else {
    const tickers = await getJSON("https://www.sec.gov/files/company_tickers.json");
    const hit = Object.values<any>(tickers).find((t) => t.ticker === TICKER);
    if (!hit) throw new Error(`Ticker ${TICKER} not found in SEC company_tickers.json (delisted? pass --cik)`);
    cik10 = String(hit.cik_str).padStart(10, "0");
    name = hit.title;
  }
  console.log(`[ingest] CIK ${cik10} — ${name}`);

  // 2. companyfacts — parsed by the SHARED core (same code the browser runs)
  const factsUrl = `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik10}.json`;
  const facts = await getJSON(factsUrl);
  const gaap = facts.facts?.["us-gaap"] ?? {};
  const dei = facts.facts?.dei ?? {};

  const ends = pickYearEnds(gaap, YEARS, TO_FY);
  if (ends.length < 2) throw new Error("Fewer than 2 fiscal years found — cannot compute trends.");
  console.log(`[ingest] fiscal year ends: ${ends.join(", ")}`);
  const years = buildYears(gaap, factsUrl, ends) as any[];

  // 3. submissions: MD&A sources + 8-K 4.02 restatement scan
  const subs = await getJSON(`https://data.sec.gov/submissions/CIK${cik10}.json`);
  if (CIK_ARG && subs.name) name = subs.name;
  const sic: string | null = subs.sic ?? null;
  const sicDescription: string | null = subs.sicDescription ?? null;
  console.log(`[ingest] SIC ${sic ?? "?"} — ${sicDescription ?? "?"}`);
  const recent = subs.filings.recent;
  const filings: Filing[] = recent.form.map((f: string, i: number) => ({
    form: f,
    accession: recent.accessionNumber[i],
    primaryDocument: recent.primaryDocument[i],
    filingDate: recent.filingDate[i],
    reportDate: recent.reportDate[i],
    items: recent.items?.[i] ?? "",
  }));
  // older filings live in paged "files"
  for (const extra of subs.filings.files ?? []) {
    try {
      const page = await getJSON(`https://data.sec.gov/submissions/${extra.name}`);
      page.form.forEach((f: string, i: number) =>
        filings.push({
          form: f, accession: page.accessionNumber[i], primaryDocument: page.primaryDocument[i],
          filingDate: page.filingDate[i], reportDate: page.reportDate[i], items: page.items?.[i] ?? "",
        })
      );
    } catch (e) {
      console.warn(`[ingest] could not load older submissions page: ${e}`);
    }
  }

  // restatements: best-effort — 8-Ks whose item list includes 4.02 (shared core)
  const restatementEvents = scanRestatements(filings, cik10);
  console.log(`[ingest] 8-K Item 4.02 filings found (best-effort): ${restatementEvents.length}`);

  // 4. MD&A (Item 7) text from each year's 10-K
  const tenKs = filings.filter((f) => f.form === "10-K" || f.form === "10-K/A");
  for (const y of years) {
    // a 10-K whose reportDate matches the fiscal year end (prefer original 10-K)
    const match =
      tenKs.find((f) => f.form === "10-K" && f.reportDate === y.end) ??
      tenKs.find((f) => f.reportDate === y.end);
    if (!match) continue;
    const url = `https://www.sec.gov/Archives/edgar/data/${Number(cik10)}/${match.accession.replace(/-/g, "")}/${match.primaryDocument}`;
    try {
      const html = await (await politeFetch(url)).text();
      const text = htmlToText(html);
      const mdna = extractItem7(text);
      y.mdna = {
        text: mdna ? mdna.slice(0, 20000) : null,
        extracted: Boolean(mdna),
        truncated: Boolean(mdna && mdna.length > 20000),
        form: match.form,
        filed: match.filingDate,
        source: url,
        note: mdna
          ? "Item 7 extracted by pattern match from the primary 10-K document; verify against source."
          : "Item 7 boundary not found by pattern match — raw filing linked.",
      };
      console.log(`[ingest] MD&A FY${y.fy}: ${mdna ? `${mdna.length} chars` : "NOT FOUND"} (${url})`);
    } catch (e) {
      console.warn(`[ingest] MD&A fetch failed for FY${y.fy}: ${e}`);
      y.mdna = { text: null, extracted: false, form: match.form, filed: match.filingDate, source: url, note: `fetch failed: ${e}` };
    }
  }

  // 5. shares outstanding (dei) — latest instant value (shared core)
  const shares: SourcedValue | null = pickShares(dei, factsUrl);

  // 6. market snapshot (free provider, stamped)
  let market: any = {
    provider: null, price: null, priceAsOf: null, currency: null,
    sharesOutstanding: shares ? shares.value : null,
    sharesAsOf: shares ? shares.end : null,
    sharesSource: shares ? shares.tag : null,
    marketCap: null,
    note: null,
  };
  const provider = process.env.MARKET_PROVIDER ?? "yahoo";
  try {
    if (provider === "finnhub") {
      const key = process.env.FINNHUB_KEY;
      if (!key) throw new Error("FINNHUB_KEY not set");
      const q = await getJSON(`https://finnhub.io/api/v1/quote?symbol=${TICKER}&token=${key}`);
      market.provider = "finnhub.io free tier";
      market.price = q.c;
      market.priceAsOf = new Date(q.t * 1000).toISOString();
      market.currency = "USD";
    } else {
      const q = await getJSON(`https://query1.finance.yahoo.com/v8/finance/chart/${TICKER}?range=1d&interval=1d`);
      const meta = q.chart?.result?.[0]?.meta;
      if (!meta?.regularMarketPrice) throw new Error("no price in response");
      market.provider = "Yahoo Finance public chart API (query1.finance.yahoo.com, no key)";
      market.price = meta.regularMarketPrice;
      market.priceAsOf = new Date(meta.regularMarketTime * 1000).toISOString();
      market.currency = meta.currency;
    }
    if (market.price != null && shares) {
      market.marketCap = market.price * shares.value;
      market.note = "Market cap = snapshot price × latest reported shares outstanding (dei). Snapshot taken once at ingest and committed; it is NOT live.";
    }
  } catch (e) {
    console.warn(`[ingest] market snapshot failed (${provider}): ${e}`);
    market.note = `Market snapshot unavailable at ingest (${e}). Z-Score market-value term will be null.`;
  }

  // 7. write
  const out = {
    schemaVersion: 1,
    ticker: TICKER,
    cik: cik10,
    name,
    sic,
    sicDescription,
    ingestedAt: new Date().toISOString(),
    sources: {
      fundamentals: factsUrl,
      submissions: `https://data.sec.gov/submissions/CIK${cik10}.json`,
      userAgentPolicy: "SEC fair-access: identified User-Agent, <10 req/s",
    },
    market,
    restatements: {
      method: RESTATEMENT_METHOD,
      queriedAt: new Date().toISOString(),
      events: restatementEvents,
    },
    years,
  };
  const outDir = join(__dirname, "..", "src", "data", "companies");
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, `${TICKER.toLowerCase()}.json`);
  writeFileSync(outPath, JSON.stringify(out, null, 2));
  console.log(`[ingest] wrote ${outPath}`);

  // null-field report (integrity rule: nulls are committed, never filled)
  for (const y of years) {
    const nulls = Object.entries(y.fields).filter(([, v]) => v === null).map(([k]) => k);
    if (nulls.length) console.log(`[ingest] FY${y.fy} null fields: ${nulls.join(", ")}`);
  }
}

// ---------- HTML -> text + Item 7 extraction ----------
function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#8217;|&rsquo;|’/g, "'")
    .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;|[“”]/g, '"')
    .replace(/&#\d+;|&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

main().catch((e) => {
  console.error(`[ingest] FAILED: ${e}`);
  process.exit(1);
});
