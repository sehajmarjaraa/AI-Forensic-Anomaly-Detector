# forensic-flags

A forensic accounting screen in the style of a short-seller research desk, built as a static
personal-project site. It loads **real companies' SEC filings**, computes a full quantitative
red-flag panel **deterministically in the browser**, and surfaces **narrative-versus-numbers
gaps** between management's MD&A commentary and the filed figures.

**Every quantitative figure is real and traceable** — each carries its XBRL tag, accession
number, period end, and filing date. The LLM layer only *reads* the computed numbers and the
real MD&A text; it never computes a ratio.

> **Disclaimer (also pinned in the UI):** this is an educational quantitative screen using
> public SEC filings as of the stated dates. Flags are screening signals for further
> diligence — not findings of fraud, not accusations against any company, and not
> investment advice.

## Quick start

```bash
npm install
npm run dev        # full site, no API key, no network calls at runtime
npm run build      # static build to dist/
```

First load shows a real company (Lumen Technologies, FY2020–FY2025) with real, dated
forensic scores and a precomputed set of narrative gaps — **no key, no network**. Company
switching and the stress test are pure client-side recomputation.

## Preloaded companies

| Ticker | Why it's here | Data |
|---|---|---|
| **LUMN** — Lumen Technologies | Current large cap, shown neutrally as a live screen | FY2020–FY2025 10-Ks |
| **TUP** — Tupperware Brands | Historical **true positive on the public record**: filed an 8-K Item 4.02 (non-reliance) on 2023-03-16 and restated FY2020–FY2021 in its late FY2022 10-K | FY2017–FY2022 10-Ks |

## Screen any ticker (the **+ Ticker** tab)

Beyond the two flagship companies, the **+ Ticker** tab screens any US-listed
issuer: type a ticker and the *same* deterministic engine computes the full
panel, then paste that company's MD&A/transcript + your own Anthropic key for
the narrative-gap layer. It works in two tiers, for reliability:

1. **Bundled (instant, offline, always works).** A curated basket of ~17
   well-known issuers (AAPL, INTC, F, BA, GME, AMC, NKE, M, KO, NFLX, UBER, PFE,
   XOM, T, DIS, KSS, JPM) is pre-ingested at build time into
   [src/data/basket/](src/data/basket/) (`npm run build:basket`, fundamentals
   only, ~35 KB each, lazy-loaded per company). These never touch the network at
   runtime. The suggestion chips are all bundled.
2. **Live (best-effort).** Any other ticker is fetched live from
   `data.sec.gov`. That host sits behind Akamai, which **403s any request
   carrying a browser `Origin` header** (so a static site can't call EDGAR
   directly) and **rate-limits shared proxy IPs**, so the two GETs route through
   the free, no-key [Jina reader proxy](https://jina.ai/reader)
   (`https://r.jina.ai/<url>`). When SEC rate-limits the shared proxy the loader
   retries with backoff and otherwise shows a clear "try again in ~30–60s"
   message — which is exactly why the common names are bundled instead.

Ticker→CIK is resolved offline from a committed trimmed map
([src/data/tickers.json](src/data/tickers.json), `npm run build:tickers`). Both
tiers build CompanyData through the same shared assembler
([src/ingest/assemble.ts](src/ingest/assemble.ts)) and core transforms
([src/ingest/core.ts](src/ingest/core.ts)) as each other and as the Node
pipeline, so output is identical everywhere. All custom screens use the
book-equity Altman **Z′** variant (no market snapshot in the browser).

**Ticker + key = the full flagship output.** The + Ticker form takes an
optional Anthropic API key. With a key, after the panel loads the app
auto-fetches that company's latest 10-K through the proxy, extracts Item 7
MD&A with the same shared best-effort extractor the Node pipeline uses, and
runs the narrative-gap layer — so a custom ticker produces the same complete
output as the flagship companies (panel + gaps + narrative composite). The key
lives in React state only, is never stored, and is sent nowhere except
`api.anthropic.com`; progress and failures (proxy rate-limit, restructured
10-Ks that defeat MD&A extraction, invalid key) are surfaced inline, and the
manual paste box remains as the fallback. Without a key, the full quantitative
panel and deterministic composite still render. Restatement flags are
recency-weighted: an Item 4.02 filed within the analyzed window is a
strength-10 red flag; one predating the window (e.g. Ford's 2006 filing on a
FY2020–25 panel) is shown as low-strength historical context instead.

**Accuracy across issuers.** XBRL tags vary by company, so the engine: (a)
derives **EBIT = pretax income + interest expense** when a company doesn't tag
`OperatingIncomeLoss` (oil/pharma/telecom/apparel) — without this their Altman
Z couldn't compute; (b) tries several COGS/PP&E/debt tag variants; (c) marks
any genuinely-unreported line item as `—`, never estimated; and (d) **detects
financial-sector issuers by SIC code (6000–6799)** — banks, insurers, REITs —
and *suppresses* the Beneish/Altman scores with a prominent notice, because
those models assume a classified balance sheet that financials don't present
(the accrual/cash-conversion checks that still apply are shown).

## Data ingest (`npm run ingest`)

```bash
SEC_USER_AGENT="Your Name you@example.com" npm run ingest -- --ticker LUMN --years 6
# delisted issuers aren't in the SEC ticker map — pass the CIK directly:
SEC_USER_AGENT="..." npm run ingest -- --ticker TUP --cik 1008654 --years 6 --to-fy 2022
```

The pipeline ([scripts/ingest.ts](scripts/ingest.ts)):

1. resolves ticker → CIK via `https://www.sec.gov/files/company_tickers.json`;
2. pulls 5–6 years of fundamentals from EDGAR XBRL
   `https://data.sec.gov/api/xbrl/companyfacts/CIK{10-digit}.json`
   (revenue, receivables, COGS, gross profit, SG&A, inventory, payables, current assets,
   PP&E, depreciation, total assets/liabilities, current liabilities, long-term debt,
   retained earnings, net income, CFO, EBIT — each with tag/accession/filed date);
3. extracts **Item 7 MD&A text** from each year's 10-K primary document (pattern-matched,
   keyword-scored to skip TOC rows and cross-references; stored with source URL and a
   best-effort note);
4. snapshots **price and market cap once** from a configurable free provider
   (`MARKET_PROVIDER=yahoo` default, no key; `finnhub` with `FINNHUB_KEY` optional),
   stamped with date and committed — the site itself is fully offline;
5. detects **restatement history best-effort** via the EDGAR submissions API: 8-K filings
   whose item list includes **Item 4.02** (non-reliance). Labeled best-effort everywhere.

SEC requests carry a configurable `User-Agent` (`SEC_USER_AGENT` env or `--user-agent`)
and are throttled well under the ~10 req/s fair-access limit.

**Integrity rule:** the pipeline never fabricates a number. Unresolvable fields are
committed as `null` (the UI shows them as not reported / not applicable). Derived values
(e.g. total liabilities = liabilities&equity − equity when the issuer doesn't tag
`Liabilities`) carry an explicit `DERIVED:` tag visible in the provenance panel.

## The forensic engine ([src/engine/compute.ts](src/engine/compute.ts))

Pure deterministic TypeScript, runs in the browser; every metric exposes inputs, formula,
threshold and 5–6 year trend, with "show the math" down to the filed line item:

- **Beneish M-Score** (8-variable, Beneish 1999): −4.84 + 0.92·DSRI + 0.528·GMI + 0.404·AQI
  + 0.892·SGI + 0.115·DEPI − 0.172·SGAI + 4.679·TATA − 0.327·LVGI; flag at **M > −1.78**,
  watch above −2.22. Each component is decomposed in the UI.
- **Altman Z-Score**: original 1968 variant (1.2/1.4/3.3/0.6/1.0; zones >2.99 / 1.81–2.99 /
  <1.81) using the **dated market-cap snapshot** for the equity term. For delisted issuers
  with no snapshot, the **Z′ private-firm variant** (book equity; 0.717/0.847/3.107/0.420/0.998;
  zones >2.9 / 1.23–2.9 / <1.23) is used and labeled. Trend sparklines always use Z′ so the
  series is internally consistent.
- **Accruals ratio** = (net income − CFO) / average total assets (watch > +0.05, flag > +0.10)
- **DSO, DIO, DPO, cash conversion cycle** (DSO + DIO − DPO, 365-day basis)
- **Cash conversion ratio** = CFO / net income (earnings-quality check, with loss-year caveat)
- **Gross margin trend** and **SG&A % of revenue**, year over year
- a **consolidated red-flag list**, each with a 1–10 strength (diligence priority, not a
  probability of fraud) and the driving metric
- a **deterministic composite screen score (1–10)** and a one-line "30-second read",
  computed from the consolidated flags (a soft-max: dominated by the most severe signal,
  nudged up by breadth). This is always present for every company — no key, no MD&A, no
  LLM — so the headline screen number and takeaway show on first paint. The LLM narrative
  layer produces a *separate* commentary-informed composite when a key + MD&A are supplied;
  the two are shown side by side and clearly labelled ("quantitative screen" vs "narrative
  composite")

**Stress test:** write down receivables/inventory or haircut net PP&E (capitalized costs)
and the Z-Score, accruals, quality flags recompute live, client-side. The writedown flows
through assets, current assets, EBIT, net income and retained earnings pre-tax.

## The narrative-gap layer ([src/llm/narrativeGap.ts](src/llm/narrativeGap.ts))

One Anthropic API call (current default model `claude-opus-4-8`, structured JSON-schema
output, schema-validated with one retry) receives the computed panel + real MD&A text and
returns **gaps only**: per gap a `gap_id`, the specific real `metric_trend`, a sub-15-word
verbatim `contradictory_management_claim` (with context/source/date), `flag_strength` 1–10
(diligence priority), `pattern_consistent_with` (channel_stuffing,
premature_revenue_recognition, capitalized_expenses, related_party_transactions,
inventory_obsolescence_hiding, receivables_quality_deterioration,
off_balance_sheet_concealment, cookie_jar_reserves, round_tripping, or none), and a
`recommended_diligence_step` — plus a `composite_screen_score` (labeled a screen, not a
verdict) and a one-paragraph 30-second note framed as hypotheses.

- **Precomputed analyses** for both sample companies are committed
  ([src/data/gaps/](src/data/gaps/)) and viewable free, offline.
- The optional **live panel** takes the visitor's own key (and optionally a pasted MD&A
  excerpt or transcript). The key lives in React state only — never localStorage, never
  sent anywhere except `api.anthropic.com` — and the UI says so.

## Deploying (all free tiers)

Static output in `dist/` with relative asset paths (`base: "./"`), so it works at any path:

- **Vercel / Cloudflare Pages:** framework = Vite, build `npm run build`, output `dist`.
- **GitHub Pages:** `npm run build`, publish `dist/` (e.g. `gh-pages -d dist` or an
  actions workflow). Works under `/repo-name/` subpaths.
- **Hugging Face Spaces (static):** create a Static Space and upload the contents of `dist/`.

## Assumptions & limitations (recorded per the brief)

1. **Annual data only.** The panel uses fiscal-year figures from 10-Ks; quarterly drift is
   out of scope.
2. **Tag selection.** Each concept tries an ordered list of us-gaap tags and takes the most
   recently filed value for the period (so amended/restated figures supersede originals).
   For TUP, FY2020–FY2021 values therefore reflect the **restated** numbers from the late
   FY2022 10-K — the pre-restatement narrative is contrasted against corrected figures.
3. **Derived fields** are explicit: gross profit = revenue − COGS and total liabilities =
   liabilities&equity − equity, only where the summary tag isn't filed, always tagged `DERIVED:`.
4. **Beneish with missing inputs:** structurally absent components (e.g. no inventory for a
   telecom) are substituted at their neutral value (1 for ratio indices, 0 for TATA), noted
   in the UI; the score is suppressed entirely if fewer than 6 of 8 components compute.
5. **Z-Score market term** uses the one dated ingest snapshot (price × latest dei shares
   outstanding); it is not live. Historical Z trend uses the book-equity Z′ variant.
6. **MD&A extraction is best-effort** (regex + keyword scoring over the primary 10-K HTML);
   stored text is capped at 20k chars and may start mid-section for unusual documents
   (TUP FY2020/FY2021). Every extract links its authoritative source filing and carries a note.
7. **Restatement detection is best-effort:** 8-K Item 4.02 via the submissions API misses
   restatements disclosed by other means.
8. **Market snapshot for delisted issuers** is null (TUP) — committed as null, never faked.
9. **Stress test** assumes no tax shield on writedowns (conservative, stated in the UI).
10. **Temperature:** the brief asked for temperature 0; the current default Anthropic model
    (`claude-opus-4-8`) removed sampling parameters entirely, so the call carries none and
    determinism is approximated via schema-constrained structured output.
11. **Precomputed gap files** were authored from the committed panel and verbatim MD&A
    quotes (same schema as the live call) so first load works with zero network; the method
    note in each file says exactly that.
12. **Live + Ticker tab** depends on the public `r.jina.ai` proxy to reach
    Akamai-protected `data.sec.gov` from the browser (direct browser fetch is
    403-blocked at the CDN). If that proxy is down or rate-limited, the live tab
    shows a clear error; the two committed companies are unaffected. The live
    path is intentionally read-through only — no key, fundamentals only, Z′
    variant — and is a best-effort enhancement, not a guaranteed-uptime service.
13. Builder links in the footer are placeholders — set `LINKS` in [src/App.tsx](src/App.tsx).

## Stack

Vite + React + TypeScript + Tailwind v4 (static build), self-hosted Inter Tight & JetBrains
Mono (no runtime font CDN), hand-rolled SVG sparklines, `@anthropic-ai/sdk` (browser, visitor
key only), Node + tsx ingest script. No backend, no paid services.
