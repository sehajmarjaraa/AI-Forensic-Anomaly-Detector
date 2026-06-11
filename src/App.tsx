import { useMemo, useState } from "react";
import lumnRaw from "./data/companies/lumn.json";
import tupRaw from "./data/companies/tup.json";
import lumnGaps from "./data/gaps/lumn.json";
import tupGaps from "./data/gaps/tup.json";
import type { CompanyData } from "./engine/types";
import { computePanel } from "./engine/compute";
import { unsupportedSector } from "./ingest/core";
import { analyzeNarrativeGaps, type GapAnalysis } from "./llm/narrativeGap";
import { ingestTickerLive, fetchLatestMdnaLive, basketTickers } from "./ingest/browserIngest";
import { CountUp, SectionTitle } from "./components/ui";
import { MetricCard, RedFlagList, ScoreBreakdowns, StressTest } from "./components/Panel";
import { GapSection, LiveAnalyzer } from "./components/Gaps";
import { Provenance } from "./components/Provenance";

type NarrativeStatus = "idle" | "mdna" | "llm" | "done" | "failed";

interface Entry {
  data: CompanyData;
  gaps: GapAnalysis | null;
  gapsBadge?: string;
  narrative?: { status: NarrativeStatus; error: string | null };
  tagline: string;
  custom?: boolean;
  warnings?: string[];
  source?: "bundled" | "live";
}

const COMPANIES: Record<string, Entry> = {
  LUMN: {
    data: lumnRaw as unknown as CompanyData,
    gaps: lumnGaps as unknown as GapAnalysis,
    tagline: "Current large cap — shown neutrally as a live screen",
  },
  TUP: {
    data: tupRaw as unknown as CompanyData,
    gaps: tupGaps as unknown as GapAnalysis,
    tagline: "Historical case — restatement on the public record (8-K Item 4.02, 2023)",
  },
};

const LINKS = {
  name: "Sehaj Marjara",
  linkedin: "https://www.linkedin.com/in/sehajmarjara/",
  github: "https://github.com/sehajmarjaraa",
  email: "mailto:sehajmarjaraa@gmail.com",
  resume: "#resume", // placeholder — link the PDF when provided
};

type View = keyof typeof COMPANIES | "__custom__";

export default function App() {
  const [view, setView] = useState<View>("LUMN");
  const [customData, setCustomData] = useState<CompanyData | null>(null);
  const [customWarnings, setCustomWarnings] = useState<string[]>([]);
  const [customSource, setCustomSource] = useState<"bundled" | "live">("live");
  // narrative-gap run for custom tickers (visitor's key — held in state only)
  const [customGaps, setCustomGaps] = useState<GapAnalysis | null>(null);
  const [customGapsBadge, setCustomGapsBadge] = useState("");
  const [narrStatus, setNarrStatus] = useState<NarrativeStatus>("idle");
  const [narrError, setNarrError] = useState<string | null>(null);

  const resetNarrative = () => { setCustomGaps(null); setCustomGapsBadge(""); setNarrStatus("idle"); setNarrError(null); };

  // Auto-run the narrative-gap layer when the visitor supplied a key with the
  // ticker: fetch the latest 10-K via the proxy, extract MD&A (best-effort),
  // one schema-validated LLM call on their key. Same output as the flagship
  // companies' precomputed analyses.
  const runNarrative = async (data: CompanyData, apiKey: string) => {
    setCustomGaps(null); setNarrError(null); setNarrStatus("mdna");
    try {
      const mdna = await fetchLatestMdnaLive(data);
      if (!mdna) {
        throw new Error(
          `Couldn't auto-extract Item 7 MD&A from ${data.ticker}'s latest 10-K — some issuers restructure their filings. Your key still works: paste an MD&A or transcript excerpt in the analyzer at section 05 below.`
        );
      }
      setNarrStatus("llm");
      const res = await analyzeNarrativeGaps({
        apiKey,
        panel: computePanel(data),
        commentary: mdna.text,
        commentaryLabel: `${data.ticker} FY${mdna.fy} 10-K Item 7 MD&A (filed ${mdna.filed}, ${mdna.source}) — auto-extracted, best-effort`,
      });
      setCustomGaps(res);
      setCustomGapsBadge(
        `Live analysis · claude-opus-4-8 · ${new Date().toISOString().slice(0, 10)} · your key (held in memory only) · MD&A auto-fetched from the FY${mdna.fy} 10-K filed ${mdna.filed} (best-effort extraction — verify quotes against the source filing)`
      );
      setNarrStatus("done");
    } catch (e: any) {
      setNarrError(e?.message ?? String(e));
      setNarrStatus("failed");
    }
  };

  const entry: Entry | null =
    view === "__custom__"
      ? customData
        ? {
            data: customData,
            gaps: customGaps,
            gapsBadge: customGapsBadge || undefined,
            narrative: { status: narrStatus, error: narrError },
            tagline:
              customSource === "bundled"
                ? "Bundled screen — pre-ingested from SEC EDGAR, loaded offline"
                : "Live screen — fetched from SEC EDGAR in your browser just now",
            custom: true,
            warnings: customWarnings,
            source: customSource,
          }
        : null
      : COMPANIES[view];

  return (
    <div className="min-h-screen pb-24">
      <header className="border-b hairline sticky top-0 z-20 bg-bg/85 backdrop-blur">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <a href="#" className="flex items-center gap-2.5" onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
            <span className="w-8 h-8 rounded-lg bg-accent/15 border border-accent/25 flex items-center justify-center">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
                <path d="M4 14V2h8l-2.5 3L12 8H5" stroke="var(--color-accent)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <span className="num text-[15px] font-semibold tracking-tight">
              <span className="text-ink">forensic</span><span className="text-accent">flags</span>
            </span>
          </a>
          <nav className="flex items-center gap-5 sm:gap-7">
            <a href="#panel" className="hidden md:inline text-[13.5px] text-dim hover:text-ink transition-colors">Panel</a>
            <a href="#gaps" className="hidden md:inline text-[13.5px] text-dim hover:text-ink transition-colors">Narrative</a>
            <a href="#data" className="hidden md:inline text-[13.5px] text-dim hover:text-ink transition-colors">Data</a>
            <a
              href={LINKS.github}
              target="_blank"
              rel="noreferrer"
              className="text-[13.5px] text-ink border hairline rounded-lg px-4 py-1.5 hover:border-accent/50 transition-colors"
            >
              GitHub
            </a>
          </nav>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6">
        {/* company switcher */}
        <div className="flex flex-wrap items-center gap-1.5 pt-8">
          <span className="num text-[10.5px] uppercase tracking-[0.18em] text-faint mr-2">on screen</span>
          {Object.entries(COMPANIES).map(([t, e]) => (
            <button
              key={t}
              onClick={() => setView(t as View)}
              className={`num text-[12px] px-3 py-1.5 rounded-md border transition-colors ${
                t === view ? "border-accent/50 text-accent bg-accent/10" : "border-line text-dim hover:text-ink hover:border-faint"
              }`}
              title={e.data.name}
            >
              {t}
            </button>
          ))}
          <button
            onClick={() => setView("__custom__")}
            className={`num text-[12px] px-3 py-1.5 rounded-md border transition-colors ${
              view === "__custom__" ? "border-accent/50 text-accent bg-accent/10" : "border-line text-dim hover:text-ink hover:border-faint"
            }`}
            title="Screen any US-listed ticker"
          >
            + Ticker
          </button>
        </div>

        {view === "__custom__" && (
          <CustomLoader
            loaded={Boolean(customData)}
            onLoaded={(d, w, s, apiKey) => {
              setCustomData(d); setCustomWarnings(w); setCustomSource(s);
              resetNarrative();
              if (apiKey) void runNarrative(d, apiKey);
            }}
            onReset={() => { setCustomData(null); setCustomWarnings([]); resetNarrative(); }}
          />
        )}
        {entry && <ScreenBody key={entry.data.ticker + (entry.custom ? "-live" : "")} entry={entry} />}
      </main>

      {/* always-visible disclaimer */}
      <div className="fixed bottom-0 inset-x-0 z-30 border-t hairline bg-bg/95 backdrop-blur">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-2 text-[10.5px] leading-snug text-faint">
          Educational screen on public SEC filings (as of the stated dates). Flags are screening signals for further diligence — not
          findings of fraud, not accusations, not investment advice.
        </div>
      </div>
    </div>
  );
}

// ---------- live ticker loader ----------

// all bundled — load instantly and fully offline
const SUGGESTIONS = ["AAPL", "INTC", "F", "BA", "GME", "AMC", "NKE", "M", "XOM", "JPM"];

function CustomLoader({ loaded, onLoaded, onReset }: {
  loaded: boolean;
  onLoaded: (d: CompanyData, warnings: string[], source: "bundled" | "live", apiKey: string) => void;
  onReset: () => void;
}) {
  const [ticker, setTicker] = useState("");
  const [apiKey, setApiKey] = useState(""); // React state only — never persisted
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bundled = new Set(basketTickers());

  const run = async (t: string) => {
    const sym = t.trim().toUpperCase();
    if (!sym) return;
    setBusy(true); setError(null);
    try {
      const { data, warnings, source } = await ingestTickerLive(sym);
      onLoaded(data, warnings, source, apiKey.trim());
    } catch (e: any) {
      onReset();
      setError(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="pt-12 sm:pt-14 pb-2">
      <div className="num text-[11px] uppercase tracking-[0.18em] text-faint mb-3">screen any ticker · sec edgar</div>
      <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight leading-[1.05] mb-3">
        Run the full screen on any US-listed company
      </h1>
      <p className="text-dim text-sm max-w-2xl leading-relaxed mb-5">
        Enter a ticker and the same deterministic engine computes the full forensic panel — no key needed. A curated set of
        well-known names is bundled and loads instantly offline; any other US-listed ticker is fetched live from SEC EDGAR
        (best-effort — see note below). Then paste that company's MD&A or a transcript excerpt into the scenario box below the
        panel to run the narrative-gap layer on your own Anthropic key.
      </p>
      <div className="flex flex-col gap-2 max-w-xl">
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            value={ticker}
            onChange={(e) => setTicker(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") run(ticker); }}
            placeholder="ticker, e.g. INTC"
            autoCapitalize="characters"
            spellCheck={false}
            className="flex-1 bg-bg border hairline rounded-md px-3 py-2.5 num text-[14px] uppercase placeholder:normal-case placeholder:text-faint focus:outline-none focus:border-accent/60"
          />
          <button
            onClick={() => run(ticker)}
            disabled={!ticker.trim() || busy}
            className="num text-[13px] bg-accent/15 text-accent border border-accent/40 rounded-md px-5 py-2.5 hover:bg-accent/25 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
          >
            {busy ? (bundled.has(ticker.trim().toUpperCase()) ? "loading…" : "fetching EDGAR…") : "screen it →"}
          </button>
        </div>
        <input
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") run(ticker); }}
          placeholder="Anthropic API key — optional: auto-runs the narrative-gap analysis too"
          autoComplete="off"
          className="w-full bg-bg border hairline rounded-md px-3 py-2.5 num text-[13px] placeholder:text-faint focus:outline-none focus:border-accent/60"
        />
        <p className="text-[11px] text-faint leading-relaxed">
          Without a key you get the full quantitative panel. With a key, the latest 10-K's MD&A is auto-fetched and the
          narrative-gap layer runs too — the same output as the flagship companies. The key lives in React state only, is never
          stored, and is sent nowhere except <span className="num">api.anthropic.com</span>.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 mt-3">
        <span className="num text-[11px] text-faint">bundled · instant:</span>
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            onClick={() => { setTicker(s); run(s); }}
            disabled={busy}
            className="num text-[11px] text-dim border hairline rounded px-2 py-0.5 hover:text-accent hover:border-accent/40 disabled:opacity-40"
          >
            {s}
          </button>
        ))}
      </div>
      {error && <div className="text-neg text-[12.5px] num mt-3 max-w-2xl leading-relaxed">{error}</div>}
      {loaded && (
        <button onClick={() => { setTicker(""); onReset(); }} className="mt-4 text-[12px] num text-accent hover:underline">
          ← screen a different ticker
        </button>
      )}
      {!loaded && (
        <p className="num text-[10.5px] text-faint mt-5 max-w-2xl leading-relaxed">
          {bundled.size} well-known tickers are bundled (ingested at build time, loaded offline — always instant). Any other ticker
          is fetched live from data.sec.gov through a free public proxy (the SEC's CDN blocks direct browser requests and
          rate-limits the shared proxy, so live screens can take a few seconds or occasionally ask you to retry). All screens use the
          book-equity Altman Z′ variant (no market snapshot in the browser) and don't auto-fetch MD&A; some issuers report sparse
          XBRL and may not compute every metric — those are shown as “—”, never estimated.
        </p>
      )}
    </section>
  );
}

// ---------- shared screen body (preloaded + live) ----------

function ScreenBody({ entry }: { entry: Entry }) {
  const panel = useMemo(() => computePanel(entry.data), [entry.data]);
  const redCount = panel.flags.filter((f) => f.severity === "red").length;
  const amberCount = panel.flags.filter((f) => f.severity === "amber").length;
  const latest = entry.data.years.at(-1)!;
  const gaps = entry.gaps;

  // Honest applicability notice: Beneish/Altman don't fit financials, and some
  // issuers file sparse XBRL so a score can't be computed from standard tags.
  const sector = unsupportedSector(entry.data.sic);
  const mNull = panel.beneish.score == null;
  const zNull = panel.altman.score == null;
  const missing = [mNull ? "M-Score" : null, zNull ? "Z-Score" : null].filter(Boolean).join(" and ");
  const notice = sector
    ? {
        tone: "amber" as const,
        title: `${entry.data.name} is ${sector.label} — these models don't apply`,
        body: `The Beneish M-Score, Altman Z-Score and working-capital ratios are calibrated on non-financial operating companies with a classified balance sheet${entry.data.sicDescription ? ` (this issuer's SIC is ${entry.data.sic} · ${entry.data.sicDescription})` : ""}. For financial institutions they are not meaningful and are suppressed. The earnings-quality checks that don't depend on that structure (accruals ratio, cash-conversion) are still shown where the inputs exist.`,
      }
    : missing
    ? {
        tone: "amber" as const,
        title: `Partial coverage: ${missing} couldn't be computed for ${entry.data.ticker}`,
        body: `This issuer doesn't report every required line item under the standard XBRL tags this screen reads (e.g. a single cost-of-revenue or operating-income line), so ${missing} is suppressed rather than estimated. Every metric that does compute below is real and sourced; missing inputs are shown as "—", never guessed.`,
      }
    : null;

  return (
    <>
      <section className={`${entry.custom ? "pt-6" : "pt-10 sm:pt-16"} pb-12`}>
        {!entry.custom && (
          <>
            <h1 className="text-4xl sm:text-6xl font-semibold tracking-tight leading-[1.08]">
              <span className="text-ink">Management tells the story.</span>
              <br />
              <span className="text-faint">The filings keep the score.</span>
            </h1>
            <p className="text-dim text-[15px] sm:text-base mt-7 max-w-2xl leading-relaxed">
              A forensic-accounting screen built from <span className="text-ink">{entry.data.name}</span>'s real SEC filings —
              Beneish M-Score, Altman Z-Score, accrual and working-capital diagnostics, recomputed live in your browser as you
              stress it. Every number is sourced and dated. The only thing the LLM does is read the numbers against
              management's own words.
            </p>
          </>
        )}
        {entry.custom && (
          <>
            <div className="num text-[11px] uppercase tracking-[0.18em] text-faint mb-3">{entry.tagline}</div>
            <h1 className="text-3xl sm:text-5xl font-semibold tracking-tight leading-[1.05]">
              {entry.data.name}
              <span className="num text-faint text-lg sm:text-2xl font-normal ml-3">{entry.data.ticker}</span>
            </h1>
          </>
        )}

        {/* stat strip */}
        <div className="mt-10 border hairline grid grid-cols-2 lg:grid-cols-4 gap-px bg-line rounded-lg overflow-hidden">
          <StripStat
            label={`${entry.data.ticker} · M-Score FY${panel.beneish.fy}`}
            value={panel.beneish.score}
            format={(v) => v.toFixed(2)}
            tone={panel.beneish.flagged ? "neg" : "pos"}
            sub={panel.beneish.flagged == null ? "insufficient inputs" : panel.beneish.flagged ? "above −1.78 threshold" : "below −1.78 threshold"}
          />
          <StripStat
            label={`${panel.altman.variant === "original" ? "Z-Score" : "Z′-Score"} · FY${panel.altman.fy}`}
            value={panel.altman.score}
            format={(v) => v.toFixed(2)}
            tone={panel.altman.zone === "distress" ? "neg" : panel.altman.zone === "grey" ? "warn" : "pos"}
            sub={panel.altman.zone ? `${panel.altman.zone} zone` : "n/a"}
          />
          <StripStat
            label="Red flags"
            value={redCount}
            format={(v) => v.toFixed(0)}
            tone={redCount > 0 ? "neg" : "pos"}
            sub={`${amberCount} watch-level · live below`}
          />
          <StripStat
            label="Composite screen"
            value={panel.screen.score}
            format={(v) => `${v.toFixed(0)}/10`}
            tone={panel.screen.band === "high" ? "neg" : panel.screen.band === "clean" ? "pos" : "warn"}
            sub={`${panel.screen.band} · a screen, not a verdict`}
          />
        </div>

        <div className="num text-[11px] text-faint mt-4">
          data as filed through {latest.end} ·{" "}
          {entry.source === "live"
            ? `fetched live ${entry.data.ingestedAt.slice(0, 10)} from data.sec.gov via proxy`
            : entry.source === "bundled"
            ? `bundled snapshot, ingested ${entry.data.ingestedAt.slice(0, 10)} from data.sec.gov`
            : `snapshot ${entry.data.ingestedAt.slice(0, 10)}`}{" "}
          · {entry.source === "live" ? "your browser, your" : "zero API calls, zero"} keys
        </div>
        {entry.warnings && entry.warnings.length > 0 && (
          <div className="num text-[11px] text-warn mt-2 space-y-0.5">
            {entry.warnings.map((w, i) => <div key={i}>⚠ {w}</div>)}
          </div>
        )}

        {!entry.custom && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 mt-8">
            <a
              href="#panel"
              className="bg-ink text-bg text-[14px] font-medium rounded-lg px-5 py-3 hover:opacity-90 transition-opacity"
            >
              Open the screen ↓
            </a>
            <div className="text-[13px] text-faint">
              Built by <span className="text-dim font-medium">{LINKS.name}</span>
              {" · "}
              <a className="hover:text-ink transition-colors" href={LINKS.linkedin} target="_blank" rel="noreferrer">LinkedIn</a>
              {" · "}
              <a className="hover:text-ink transition-colors" href={LINKS.github} target="_blank" rel="noreferrer">GitHub</a>
              {" · "}
              <a className="hover:text-ink transition-colors" href={LINKS.resume} target="_blank" rel="noreferrer">Resume</a>
            </div>
          </div>
        )}
      </section>

      {notice && (
        <div className="mt-2 mb-2 rounded-lg border border-warn/30 bg-warn/[0.06] p-4">
          <div className="flex gap-3">
            <span className="text-warn text-sm mt-0.5">⚠</span>
            <div>
              <div className="text-[13.5px] font-medium text-warn">{notice.title}</div>
              <p className="text-[12.5px] text-dim mt-1 leading-relaxed max-w-3xl">{notice.body}</p>
            </div>
          </div>
        </div>
      )}

      <section className="py-10 border-t hairline" id="panel">
        <SectionTitle
          kicker="01 · forensic panel"
          title="The ratio grid"
          sub="Each metric exposes its 5–6 year trend, formula, threshold and the exact filed line items behind it. Severity color is rule-based: red = threshold crossed, amber = watch level, green = clean."
        />
        <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {panel.metrics.map((m) => <MetricCard key={m.id} m={m} />)}
        </div>

        <div className="mt-10">
          <SectionTitle
            kicker="02 · composite scores"
            title="M-Score & Z-Score, fully decomposed"
            sub="Toggle “show the math” to see all eight Beneish components and all five Altman components with their weights, contributions, and source line items."
          />
          <ScoreBreakdowns panel={panel} />
        </div>

        <div className="mt-10">
          <SectionTitle
            kicker="03 · stress test"
            title="What if the assets aren't worth that?"
            sub="Write down receivables or inventory, or haircut capitalized costs, and watch the Z-Score, accruals and quality flags recompute live. Pure client-side math — instant, free, no API."
          />
          <StressTest data={entry.data} basePanel={panel} />
        </div>

        <div className="mt-10">
          <SectionTitle
            kicker="04 · consolidated red flags"
            title={`${panel.flags.length} screening signal${panel.flags.length === 1 ? "" : "s"}`}
            sub="Sorted by diligence priority. Each flag names the metric driving it and what to check next."
          />
          <RedFlagList panel={panel} />
        </div>
      </section>

      <section className="py-10 border-t hairline" id="gaps">
        <SectionTitle
          kicker="05 · the screen"
          title="Composite screen & narrative gaps"
          sub="The composite screen score is computed deterministically from the panel above — always present, no key required. The narrative-gap layer (optional, your key) then pairs each real trend with a verbatim management quote; it only reads the numbers, never computes them."
        />

        <QuantScreen screen={panel.screen} />

        {gaps ? (
          <div className="mt-4">
            <div className="num text-[11px] uppercase tracking-[0.15em] text-faint mb-3">narrative-informed analysis ↓</div>
            <GapSection
              analysis={gaps}
              badge={
                entry.gapsBadge ??
                `Precomputed ${gaps.generatedAt} from the committed panel and MD&A — viewable with no key and no network. Method: ${gaps.method?.slice(0, 120)}…`
              }
            />
          </div>
        ) : entry.narrative && (entry.narrative.status === "mdna" || entry.narrative.status === "llm") ? (
          <div className="bg-panel2 border hairline rounded-lg p-4 mt-4 mb-4 flex items-center gap-3">
            <span className="w-2 h-2 rounded-full bg-accent animate-pulse shrink-0" />
            <div className="text-[12.5px] text-dim leading-relaxed num">
              {entry.narrative.status === "mdna"
                ? `Fetching ${entry.data.ticker}'s latest 10-K and extracting Item 7 MD&A (via proxy — can take ~10–20s)…`
                : "MD&A extracted — running the narrative-gap analysis on your key (one schema-validated call)…"}
            </div>
          </div>
        ) : entry.narrative?.status === "failed" ? (
          <div className="border border-warn/30 bg-warn/[0.06] rounded-lg p-4 mt-4 mb-4 text-[12.5px] text-dim leading-relaxed">
            <span className="text-warn font-medium">Narrative run didn't complete: </span>
            {entry.narrative.error}
          </div>
        ) : (
          <div className="bg-panel2 border hairline rounded-lg p-4 text-[12.5px] text-dim leading-relaxed mt-4 mb-4">
            The score above is the quantitative screen. To add the <span className="text-ink">narrative-gap layer</span> — which
            contrasts the numbers with management's own commentary and returns a narrative-informed composite — enter your
            Anthropic key with the ticker (it auto-fetches the MD&A), or paste an MD&A/transcript excerpt below.
          </div>
        )}
        <div className={gaps ? "mt-4" : ""}>
          <LiveAnalyzer data={entry.data} panel={panel} defaultOpen={!gaps} />
        </div>
      </section>

      <section className="py-10 border-t hairline" id="data">
        <SectionTitle
          kicker="06 · real data & methodology"
          title="Provenance: every figure, sourced and dated"
          sub="The full audit trail — endpoints, snapshot timestamps, XBRL tags, accession numbers, filing dates, and the formulas and thresholds used."
        />
        <Provenance data={entry.data} />
      </section>

      <footer className="py-10 border-t hairline text-[12.5px] text-dim space-y-4">
        <div className="flex flex-wrap gap-x-6 gap-y-2 items-center">
          <span>Built by <span className="text-ink font-medium">{LINKS.name}</span></span>
          <a className="text-accent hover:underline" href={LINKS.linkedin} target="_blank" rel="noreferrer">LinkedIn</a>
          <a className="text-accent hover:underline" href={LINKS.github} target="_blank" rel="noreferrer">GitHub</a>
          <a className="text-accent hover:underline" href={LINKS.email}>Email</a>
          <a className="text-accent hover:underline" href={LINKS.resume} target="_blank" rel="noreferrer">Resume</a>
        </div>
        <p className="text-faint leading-relaxed max-w-3xl">
          forensic-flags is an educational quantitative screen built on public SEC filings as of the dates stated above. The flags,
          scores and narrative gaps shown are screening signals intended to prompt further diligence. They are not findings of fraud,
          not accusations against any company or its management, and not investment advice. Data may contain extraction errors —
          the linked filings are authoritative.
        </p>
      </footer>
    </>
  );
}

function QuantScreen({ screen }: { screen: import("./engine/types").ScreenScore }) {
  const tone = screen.band === "high" ? "text-neg" : screen.band === "clean" ? "text-pos" : "text-warn";
  return (
    <div className="bg-panel2 border hairline rounded-lg p-5 flex flex-col sm:flex-row gap-5 items-start">
      <div className="shrink-0 text-center">
        <div className="num text-[10px] uppercase tracking-[0.15em] text-faint mb-1">quantitative screen</div>
        <CountUp value={screen.score} format={(v) => v.toFixed(0)} className={`text-4xl ${tone}`} />
        <span className="num text-faint text-sm">/10</span>
        <div className={`num text-[9.5px] uppercase tracking-wider mt-1 ${tone}`}>{screen.band}</div>
      </div>
      <div>
        <div className="num text-[10px] uppercase tracking-[0.15em] text-faint mb-1.5">the 30-second read · from the math</div>
        <p className="text-[13px] text-dim leading-relaxed">{screen.note}</p>
        <p className="num text-[10px] text-faint mt-2">
          Deterministic composite from the consolidated red flags — a diligence priority, not a probability of fraud and not a verdict.
        </p>
      </div>
    </div>
  );
}

function StripStat({ label, value, format, tone, sub }: {
  label: string; value: number | null; format: (v: number) => string;
  tone: "pos" | "warn" | "neg"; sub: string;
}) {
  const color = tone === "neg" ? "text-neg" : tone === "warn" ? "text-warn" : "text-pos";
  const subColor = tone === "neg" ? "text-neg/80" : tone === "warn" ? "text-warn/80" : "text-faint";
  return (
    <div className="bg-bg p-5 sm:p-6 rise">
      <div className="num text-[10.5px] uppercase tracking-[0.16em] text-faint">{label}</div>
      <CountUp value={value} format={format} className={`text-3xl sm:text-4xl mt-2 ${color}`} />
      <div className={`num text-[11px] mt-2 ${subColor}`}>{sub}</div>
    </div>
  );
}
