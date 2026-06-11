/**
 * "Screen any ticker" loader. Two tiers, in order:
 *
 *  1. COMMITTED BASKET — a curated set of well-known issuers pre-ingested at
 *     build time (src/data/basket/*.json, via `npm run build:basket`). These
 *     load instantly, fully offline, and ALWAYS work — no proxy, no rate limit.
 *
 *  2. LIVE proxy fetch — for anything outside the basket. data.sec.gov sits
 *     behind Akamai, which 403s browser-origin requests, so the live path goes
 *     through the free, no-key Jina reader proxy (r.jina.ai). That proxy is a
 *     shared IP, so SEC sometimes rate-limits it ("Traffic Limit" page); we
 *     detect that, retry with backoff, and otherwise report it clearly. Live is
 *     best-effort; the basket is the reliable core.
 *
 * Both tiers build the SAME CompanyData via the shared assembler (assemble.ts)
 * and run the SAME engine, so output is identical. Nothing is fabricated.
 */
import type { CompanyData } from "../engine/types";
import { assembleCompany } from "./assemble";
import { extractItem7, normalizePlainText } from "./core";

const PROXY = "https://r.jina.ai/";
const SEC_RATE_LIMIT = /Traffic Limit|exceeded the SEC|maximum allowable requests/i;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// SEC via the Jina proxy, with retry/backoff on the shared-IP rate limit
async function proxyGetText(secUrl: string): Promise<string> {
  let lastErr = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(1200 * attempt);
    let r: Response;
    try {
      r = await fetch(PROXY + secUrl, { headers: { "X-Return-Format": "text" } });
    } catch (e) {
      lastErr = `Network error reaching the SEC proxy (r.jina.ai). ${e instanceof Error ? e.message : ""}`;
      continue;
    }
    if (r.status === 429) { lastErr = "proxy_429"; continue; }
    if (!r.ok) { lastErr = `SEC proxy returned ${r.status}`; continue; }
    const text = await r.text();
    if (SEC_RATE_LIMIT.test(text.slice(0, 600))) { lastErr = "sec_rate_limit"; continue; }
    return text;
  }
  if (lastErr === "sec_rate_limit" || lastErr === "proxy_429")
    throw new Error("The SEC is rate-limiting the shared public proxy this live feature uses. Wait ~30–60s and try again — or pick one of the suggested tickers, which are bundled and always load instantly.");
  throw new Error(lastErr || `Could not fetch ${secUrl}.`);
}

async function proxyGetJSON(secUrl: string): Promise<any> {
  const text = await proxyGetText(secUrl);
  try {
    return JSON.parse(text);
  } catch {
    // a non-JSON page that isn't the rate-limit notice → likely no XBRL
    throw new Error(`SEC returned a non-JSON response for ${secUrl} — the company may not file XBRL with EDGAR.`);
  }
}

/**
 * Best-effort fetch of the latest 10-K's MD&A (Item 7) text in the browser,
 * via the proxy. Used when a visitor supplies an Anthropic key so the
 * narrative-gap layer can run without manual pasting. Returns null when the
 * filing's structure defeats the pattern extraction (e.g. restructured 10-Ks)
 * — the manual paste box remains as the fallback.
 */
export async function fetchLatestMdnaLive(
  data: CompanyData
): Promise<{ text: string; fy: number; filed: string; source: string } | null> {
  const y = [...data.years].reverse().find((yr) => yr.mdna?.source);
  if (!y?.mdna?.source) return null;
  const raw = await proxyGetText(y.mdna.source);
  const mdna = extractItem7(normalizePlainText(raw));
  if (!mdna) return null;
  return { text: mdna.slice(0, 60000), fy: y.fy, filed: y.mdna.filed, source: y.mdna.source };
}

// ---------- committed basket (offline, reliable) ----------

const basketFiles = import.meta.glob("../data/basket/*.json");
let basketIndex: Record<string, string> | null = null; // TICKER -> glob key

function buildBasketIndex() {
  basketIndex = {};
  for (const path of Object.keys(basketFiles)) {
    const m = path.match(/\/([^/]+)\.json$/);
    if (m && !m[1].startsWith("_")) basketIndex[m[1].toUpperCase()] = path; // skip _index manifest
  }
}

export function basketTickers(): string[] {
  if (!basketIndex) buildBasketIndex();
  return Object.keys(basketIndex!).sort();
}

// ---------- ticker -> CIK (committed map; SEC's own endpoint has no CORS) ----------

let tickerMap: Record<string, [string, string]> | null = null;
async function resolveTicker(ticker: string): Promise<{ cik10: string; name: string }> {
  if (!tickerMap) {
    tickerMap = (await import("../data/tickers.json")).default as unknown as Record<string, [string, string]>;
  }
  const hit = tickerMap[ticker];
  if (!hit)
    throw new Error(
      `"${ticker}" isn't in the SEC's current ticker→CIK map. It may be delisted, recently renamed (e.g. SQ→XYZ), taken private (e.g. WBA), or a non-US/OTC symbol that doesn't file XBRL with EDGAR.`
    );
  return { cik10: hit[0], name: hit[1] };
}

export interface LiveIngestResult {
  data: CompanyData;
  warnings: string[];
  source: "bundled" | "live";
}

export async function ingestTickerLive(rawTicker: string, opts?: { years?: number }): Promise<LiveIngestResult> {
  const ticker = rawTicker.trim().toUpperCase();
  if (!ticker) throw new Error("Enter a ticker symbol.");
  if (!basketIndex) buildBasketIndex();

  // tier 1 — bundled, instant, always works
  if (basketIndex![ticker]) {
    const mod = (await basketFiles[basketIndex![ticker]]()) as { default: CompanyData };
    return { data: mod.default, warnings: [], source: "bundled" };
  }

  // tier 2 — live via proxy (best-effort)
  const { cik10, name } = await resolveTicker(ticker);
  const { data, warnings } = await assembleCompany({
    ticker, cik10, name, getJSON: proxyGetJSON, years: opts?.years,
    userAgentPolicy:
      "Live browser screen: fetched via the free r.jina.ai reader proxy (data.sec.gov blocks direct browser requests at its CDN, and rate-limits shared proxies). Committed companies are ingested directly from SEC with an identified User-Agent.",
    marketNote:
      "Live screen: no market snapshot (browsers can't reach a market-data provider). The Altman Z′ book-equity variant is used and labeled, exactly as for delisted issuers.",
    mdnaNote:
      "Live screen: MD&A text is not auto-fetched in the browser. Open the source 10-K and paste an excerpt into the scenario box to run the narrative-gap layer.",
  });
  return { data, warnings, source: "live" };
}
