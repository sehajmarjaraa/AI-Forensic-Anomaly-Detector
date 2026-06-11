import { useState } from "react";
import type { CompanyData, Panel } from "../engine/types";
import { analyzeNarrativeGaps, type Gap, type GapAnalysis } from "../llm/narrativeGap";
import { CountUp, Disclosure, SectionTitle } from "./ui";

function strengthColor(s: number) {
  return s >= 8 ? "text-neg" : s >= 5 ? "text-warn" : "text-dim";
}

function GapCard({ g }: { g: Gap }) {
  return (
    <div className="bg-panel border hairline rounded-lg p-5 rise">
      <div className="flex items-start justify-between gap-3">
        <span className="num text-[10.5px] text-faint">{g.gap_id}</span>
        <span className={`num text-[12px] ${strengthColor(g.flag_strength)}`}>priority {g.flag_strength}/10</span>
      </div>
      <div className="mt-2 grid md:grid-cols-2 gap-4">
        <div>
          <div className="num text-[10px] uppercase tracking-[0.15em] text-faint mb-1.5">the numbers</div>
          <p className="text-[13px] leading-relaxed text-ink">{g.metric_trend}</p>
        </div>
        <div>
          <div className="num text-[10px] uppercase tracking-[0.15em] text-faint mb-1.5">the narrative</div>
          <p className="text-[13px] leading-relaxed">
            <span className="text-accent">“{g.contradictory_management_claim.quote}”</span>
          </p>
          <Disclosure summary="evidence & context">
            <p className="text-[12px] text-dim leading-relaxed mt-1">{g.contradictory_management_claim.context}</p>
            <p className="num text-[10.5px] text-faint mt-1.5">
              {g.contradictory_management_claim.source} · {g.contradictory_management_claim.date}
            </p>
          </Disclosure>
        </div>
      </div>
      <div className="mt-4 pt-3 border-t hairline flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-6">
        <div className="num text-[11px] text-faint shrink-0">
          pattern consistent with{" "}
          <span className={g.pattern_consistent_with === "none" ? "text-pos" : "text-warn"}>
            {g.pattern_consistent_with.replace(/_/g, " ")}
          </span>
        </div>
        <div className="text-[12px] text-dim leading-relaxed">
          <span className="text-faint">next step:</span> {g.recommended_diligence_step}
        </div>
      </div>
    </div>
  );
}

export function GapSection({ analysis, badge }: { analysis: GapAnalysis; badge: string }) {
  return (
    <div className="space-y-3">
      <div className="num text-[11px] text-faint">{badge}</div>
      {analysis.gaps.length === 0 && (
        <div className="bg-panel border hairline rounded-lg p-4 text-sm text-pos">No qualifying narrative gaps found.</div>
      )}
      {analysis.gaps.map((g) => <GapCard key={g.gap_id} g={g} />)}
      <div className="bg-panel2 border hairline rounded-lg p-5 flex flex-col sm:flex-row gap-5 items-start">
        <div className="shrink-0 text-center">
          <div className="num text-[10px] uppercase tracking-[0.15em] text-faint mb-1">narrative composite</div>
          <CountUp value={analysis.composite_screen_score} format={(v) => v.toFixed(0)} className={`text-4xl ${strengthColor(analysis.composite_screen_score)}`} />
          <span className="num text-faint text-sm">/10</span>
          <div className="num text-[9.5px] text-faint mt-1">a screen, not a verdict</div>
        </div>
        <div>
          <div className="num text-[10px] uppercase tracking-[0.15em] text-faint mb-1.5">the 30-second read · numbers + commentary</div>
          <p className="text-[13px] text-dim leading-relaxed">{analysis.composite_note}</p>
        </div>
      </div>
    </div>
  );
}

// ---------- live analyzer on visitor's key ----------

export function LiveAnalyzer({ data, panel, defaultOpen = false }: { data: CompanyData; panel: Panel; defaultOpen?: boolean }) {
  const [apiKey, setApiKey] = useState(""); // React state only — never persisted
  const latestMdna = [...data.years].reverse().find((y) => y.mdna?.text)?.mdna;
  const hasFallback = Boolean(latestMdna?.text);
  const latestFiling = [...data.years].reverse().find((y) => y.mdna?.source)?.mdna;
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GapAnalysis | null>(null);

  const run = async () => {
    setBusy(true); setError(null); setResult(null);
    try {
      const commentary = text.trim() || latestMdna?.text || "";
      if (!commentary) throw new Error("No commentary text available.");
      const res = await analyzeNarrativeGaps({
        apiKey,
        panel,
        commentary,
        commentaryLabel: text.trim()
          ? "User-pasted excerpt (MD&A or transcript)"
          : `${data.ticker} latest 10-K Item 7 MD&A (filed ${latestMdna?.filed}, ${latestMdna?.source})`,
      });
      setResult(res);
    } catch (e: any) {
      setError(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="bg-panel border hairline rounded-lg" open={defaultOpen}>
      <summary className="p-5 text-[13.5px] font-medium text-dim hover:text-ink">
        <span className="chev mr-2 text-accent">▸</span>
        {hasFallback
          ? <>Run a fresh analysis with your own Anthropic key <span className="text-faint font-normal">(optional — everything above works without one)</span></>
          : <>Paste a scenario & run the narrative-gap layer with your own Anthropic key</>}
      </summary>
      <div className="px-5 pb-5 space-y-3">
        <p className="text-[12px] text-faint leading-relaxed">
          Your key is held in React component state only — never written to localStorage, sessionStorage or cookies, and sent
          nowhere except <span className="num">api.anthropic.com</span>. The model receives the computed ratio panel and the
          commentary text; it never computes a ratio. One call, schema-validated with one retry.
        </p>
        <input
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="sk-ant-…"
          autoComplete="off"
          className="w-full bg-bg border hairline rounded-md px-3 py-2 num text-[13px] placeholder:text-faint focus:outline-none focus:border-accent/60"
        />
        {!hasFallback && latestFiling?.source && (
          <p className="text-[12px] text-faint leading-relaxed">
            Need the text? Open{" "}
            <a className="text-accent hover:underline" href={latestFiling.source} target="_blank" rel="noreferrer">
              {data.ticker}'s latest 10-K
            </a>{" "}
            (filed {latestFiling.filed}), copy a paragraph or two of Item 7 MD&A, and paste it below.
          </p>
        )}
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={hasFallback ? 5 : 7}
          placeholder={
            hasFallback
              ? `Paste an MD&A excerpt or earnings-call transcript… (leave empty to use the committed ${data.ticker} MD&A, filed ${latestMdna?.filed ?? "n/a"})`
              : `Paste ${data.ticker}'s MD&A or an earnings-call transcript excerpt here — required for the live screen, since MD&A text isn't auto-fetched in the browser.`
          }
          className="w-full bg-bg border hairline rounded-md px-3 py-2 text-[13px] placeholder:text-faint focus:outline-none focus:border-accent/60"
        />
        <button
          onClick={run}
          disabled={!apiKey || busy || (!hasFallback && !text.trim())}
          className="num text-[13px] bg-accent/15 text-accent border border-accent/40 rounded-md px-4 py-2 hover:bg-accent/25 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          {busy ? "analyzing…" : "analyze narrative gaps"}
        </button>
        {error && <div className="text-neg text-[12.5px] num">{error}</div>}
        {result && <GapSection analysis={result} badge={`Live analysis · claude-opus-4-8 · ${new Date().toISOString().slice(0, 10)} · your key`} />}
      </div>
    </details>
  );
}
