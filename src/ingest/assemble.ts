/**
 * Shared assembly of a CompanyData object from a JSON fetcher — used by BOTH
 * the live browser path (proxy fetcher) and the build-time basket script
 * (direct fetcher), so a curated/offline company and a live one are byte-for-
 * byte the same shape and run through the identical core transforms.
 *
 * Neither path fetches MD&A text or a market snapshot (the narrative layer uses
 * pasted scenario text; the book-equity Altman Z′ variant is used with no market
 * cap). Integrity rule holds: missing inputs stay null, never estimated.
 */
import type { CompanyData } from "../engine/types";
import {
  buildYears, pickYearEnds, pickShares, scanRestatements,
  RESTATEMENT_METHOD, type Filing,
} from "./core";

export interface AssembleOpts {
  ticker: string;
  cik10: string;
  name: string;
  getJSON: (secUrl: string) => Promise<any>;
  years?: number;
  userAgentPolicy: string;
  marketNote: string;
  mdnaNote: string;
}

export async function assembleCompany(opts: AssembleOpts): Promise<{ data: CompanyData; warnings: string[] }> {
  const { ticker, cik10, name, getJSON } = opts;
  const years = opts.years ?? 6;
  const warnings: string[] = [];

  const factsUrl = `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik10}.json`;
  const facts = await getJSON(factsUrl);
  const gaap = facts.facts?.["us-gaap"] ?? {};
  const dei = facts.facts?.dei ?? {};

  const ends = pickYearEnds(gaap, years);
  if (ends.length < 2)
    throw new Error(`Only ${ends.length} annual period(s) of XBRL data found for ${ticker} — need at least 2 to compute trends.`);
  const yearData = buildYears(gaap, factsUrl, ends);

  const submissionsUrl = `https://data.sec.gov/submissions/CIK${cik10}.json`;
  let filings: Filing[] = [];
  let restatementEvents: ReturnType<typeof scanRestatements> = [];
  let sic: string | null = null;
  let sicDescription: string | null = null;
  let resolvedName = name;
  try {
    const subs = await getJSON(submissionsUrl);
    sic = subs.sic ?? null;
    sicDescription = subs.sicDescription ?? null;
    if (subs.name) resolvedName = subs.name;
    const recent = subs.filings.recent;
    filings = recent.form.map((f: string, i: number) => ({
      form: f, accession: recent.accessionNumber[i], primaryDocument: recent.primaryDocument[i],
      filingDate: recent.filingDate[i], reportDate: recent.reportDate[i], items: recent.items?.[i] ?? "",
    }));
    for (const extra of subs.filings.files ?? []) {
      try {
        const page = await getJSON(`https://data.sec.gov/submissions/${extra.name}`);
        page.form.forEach((f: string, i: number) =>
          filings.push({
            form: f, accession: page.accessionNumber[i], primaryDocument: page.primaryDocument[i],
            filingDate: page.filingDate[i], reportDate: page.reportDate[i], items: page.items?.[i] ?? "",
          })
        );
      } catch {
        warnings.push("Could not load an older filings page; restatement scan may be incomplete.");
      }
    }
    restatementEvents = scanRestatements(filings, cik10);
  } catch (e) {
    warnings.push(`Restatement scan unavailable: ${e instanceof Error ? e.message : String(e)}`);
  }

  const tenKs = filings.filter((f) => f.form === "10-K" || f.form === "10-K/A");
  for (const y of yearData) {
    const match =
      tenKs.find((f) => f.form === "10-K" && f.reportDate === y.end) ??
      tenKs.find((f) => f.reportDate === y.end);
    if (match) {
      y.mdna = {
        text: null,
        extracted: false,
        form: match.form,
        filed: match.filingDate,
        source: `https://www.sec.gov/Archives/edgar/data/${Number(cik10)}/${match.accession.replace(/-/g, "")}/${match.primaryDocument}`,
        note: opts.mdnaNote,
      };
    }
  }

  const shares = pickShares(dei, factsUrl);

  const data: CompanyData = {
    schemaVersion: 1,
    ticker,
    cik: cik10,
    name: resolvedName,
    sic,
    sicDescription,
    ingestedAt: new Date().toISOString(),
    sources: {
      fundamentals: factsUrl,
      submissions: submissionsUrl,
      userAgentPolicy: opts.userAgentPolicy,
    },
    market: {
      provider: null,
      price: null,
      priceAsOf: null,
      currency: null,
      sharesOutstanding: shares?.value ?? null,
      sharesAsOf: shares?.end ?? null,
      sharesSource: shares?.tag ?? null,
      marketCap: null,
      note: opts.marketNote,
    },
    restatements: {
      method: RESTATEMENT_METHOD,
      queriedAt: new Date().toISOString(),
      events: restatementEvents,
    },
    years: yearData,
  };

  return { data, warnings };
}
