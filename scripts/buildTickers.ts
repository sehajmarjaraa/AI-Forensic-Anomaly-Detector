/**
 * Build a trimmed ticker -> [cik10, name] map committed to src/data/tickers.json,
 * used by the in-browser "screen any ticker" feature to resolve a ticker to a CIK
 * WITHOUT a network call (the SEC company_tickers.json endpoint sends no CORS
 * headers, so it can't be fetched from the browser).
 *
 *   SEC_USER_AGENT="Your Name you@example.com" npm run build:tickers
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const UA = process.env.SEC_USER_AGENT ?? "forensic-flags-portfolio owner@example.com";

const res = await fetch("https://www.sec.gov/files/company_tickers.json", {
  headers: { "User-Agent": UA },
});
if (!res.ok) throw new Error(`${res.status} fetching company_tickers.json`);
const raw = (await res.json()) as Record<string, { cik_str: number; ticker: string; title: string }>;

const map: Record<string, [string, string]> = {};
for (const v of Object.values(raw)) {
  map[v.ticker] = [String(v.cik_str).padStart(10, "0"), v.title];
}
const outDir = join(__dirname, "..", "src", "data");
mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, "tickers.json");
writeFileSync(outPath, JSON.stringify(map));
console.log(`[build:tickers] wrote ${Object.keys(map).length} tickers to ${outPath}`);
