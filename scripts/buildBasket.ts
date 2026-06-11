/**
 * Pre-ingest a curated basket of well-known issuers (fundamentals only, no MD&A
 * text, no market snapshot) so the "+ Ticker" feature has a set that loads
 * instantly and fully offline — immune to the SEC rate-limiting that makes the
 * live proxy path best-effort. Uses the SAME shared assembler/core as the live
 * path, fetching SEC directly with an identified User-Agent.
 *
 *   SEC_USER_AGENT="Your Name you@example.com" npm run build:basket
 */
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { assembleCompany } from "../src/ingest/assemble";
import tickerMap from "../src/data/tickers.json";

const __dirname = dirname(fileURLToPath(import.meta.url));
const UA = process.env.SEC_USER_AGENT ?? "forensic-flags-portfolio owner@example.com";
const map = tickerMap as unknown as Record<string, [string, string]>;

// Recognizable names spanning healthy, grey-zone and distressed screens, plus
// one bank (JPM) to exercise the "models don't apply to financials" path.
const BASKET = [
  "AAPL", "INTC", "F", "BA", "GME", "AMC", "NKE", "M",
  "KO", "NFLX", "UBER", "PFE", "XOM", "T", "DIS", "KSS", "JPM",
];

let last = 0;
async function getJSON(url: string): Promise<any> {
  const wait = 130 - (Date.now() - last);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Encoding": "gzip" } });
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  return r.json();
}

const outDir = join(__dirname, "..", "src", "data", "basket");
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const index: { ticker: string; name: string; sic: string | null }[] = [];

for (const ticker of BASKET) {
  const hit = map[ticker];
  if (!hit) { console.warn(`[basket] ${ticker} not in ticker map — skipped`); continue; }
  try {
    const { data, warnings } = await assembleCompany({
      ticker,
      cik10: hit[0],
      name: hit[1],
      getJSON,
      userAgentPolicy: `Bundled at build time, ingested directly from SEC EDGAR with User-Agent "${UA}" under fair-access throttling. Loads fully offline in the browser.`,
      marketNote: "Bundled company: no market snapshot — the Altman Z′ book-equity variant is used and labeled.",
      mdnaNote: "Bundled company: MD&A text not stored. Open the source 10-K and paste an excerpt into the scenario box to run the narrative-gap layer.",
    });
    writeFileSync(join(outDir, `${ticker.toUpperCase()}.json`), JSON.stringify(data));
    index.push({ ticker, name: data.name, sic: data.sic ?? null });
    console.log(`[basket] ${ticker.padEnd(5)} ${data.name.slice(0, 30).padEnd(31)} FY${data.years[0].fy}-${data.years.at(-1)!.fy}${warnings.length ? ` (warnings: ${warnings.length})` : ""}`);
  } catch (e) {
    console.error(`[basket] ${ticker} FAILED: ${e instanceof Error ? e.message : e}`);
  }
}

writeFileSync(join(outDir, "_index.json"), JSON.stringify(index, null, 2));
console.log(`[basket] wrote ${index.length} companies to ${outDir}`);
