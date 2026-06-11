import type { CompanyData } from "../engine/types";
import { Disclosure, MathTable, fmtUsd } from "./ui";
import type { MathItem } from "../engine/types";

export function Provenance({ data }: { data: CompanyData }) {
  return (
    <div className="space-y-4">
      <div className="bg-panel border hairline rounded-lg p-5 text-[12.5px] leading-relaxed space-y-2">
        <Row k="Issuer">{data.name} · CIK {data.cik} · {data.ticker}</Row>
        <Row k="Fundamentals">
          <a className="text-accent hover:underline break-all" href={data.sources.fundamentals} target="_blank" rel="noreferrer">{data.sources.fundamentals}</a>
        </Row>
        <Row k="Filings index">
          <a className="text-accent hover:underline break-all" href={data.sources.submissions} target="_blank" rel="noreferrer">{data.sources.submissions}</a>
        </Row>
        <Row k="Snapshot taken">{data.ingestedAt} <span className="text-faint">(committed at build; the site makes no network calls)</span></Row>
        <Row k="Market data">
          {data.market.price != null
            ? <>{data.market.provider} — price <span className="num">{data.market.currency} {data.market.price}</span> as of <span className="num">{data.market.priceAsOf}</span>; shares <span className="num">{data.market.sharesOutstanding?.toLocaleString()}</span> as of <span className="num">{data.market.sharesAsOf}</span> ({data.market.sharesSource}); market cap <span className="num">{fmtUsd(data.market.marketCap)}</span>.</>
            : <span className="text-warn">{data.market.note}</span>}
        </Row>
        {data.market.price != null && data.market.note && <Row k="">{<span className="text-faint">{data.market.note}</span>}</Row>}
        <Row k="Restatement scan">
          <span className="text-faint">{data.restatements.method}</span>
          {data.restatements.events.length > 0 ? (
            <ul className="mt-1 space-y-0.5">
              {data.restatements.events.map((e) => (
                <li key={e.accession} className="num text-[12px]">
                  <a className="text-neg hover:underline" href={e.url} target="_blank" rel="noreferrer">
                    {e.form} items {e.items} · filed {e.filingDate} · {e.accession}
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <div className="num text-[12px] text-pos mt-1">No 8-K Item 4.02 filings detected (best-effort; queried {data.restatements.queriedAt.slice(0, 10)}).</div>
          )}
        </Row>
      </div>

      <div className="bg-panel border hairline rounded-lg p-5">
        <div className="text-[13px] font-medium text-dim mb-2">Every line item, every year, with its XBRL tag and filing date</div>
        <div className="space-y-1">
          {data.years.map((y) => {
            const items: MathItem[] = Object.entries(y.fields).map(([k, s]) => ({
              label: k, value: s?.value ?? null, tag: s?.tag ?? null, end: s?.end ?? null,
              filed: s?.filed ?? null, accession: s?.accession ?? null,
            }));
            return (
              <Disclosure key={y.fy} summary={`FY${y.fy} (period ended ${y.end})${y.mdna ? ` · MD&A: ${y.mdna.extracted ? `extracted from 10-K filed ${y.mdna.filed}` : "not extracted — raw filing linked"}` : ""}`} mono>
                {y.mdna && (
                  <p className="text-[11px] text-faint mb-1">
                    {y.mdna.note}{" "}
                    <a className="text-accent hover:underline" href={y.mdna.source} target="_blank" rel="noreferrer">source filing</a>
                  </p>
                )}
                <MathTable items={items} />
              </Disclosure>
            );
          })}
        </div>
        <p className="text-[11px] text-faint mt-3 leading-relaxed">
          Tags prefixed <span className="num">DERIVED:</span> are computed from two filed line items (the formula is in the tag) because the issuer
          does not file the summary tag directly. <span className="num">null</span> means the issuer did not report that concept — the pipeline never
          substitutes an estimate.
        </p>
      </div>

      <div className="bg-panel border hairline rounded-lg p-5 text-[12.5px] text-dim leading-relaxed space-y-2">
        <div className="text-[13px] font-medium mb-1">Formulas & thresholds</div>
        <p><span className="num text-ink">Beneish M-Score</span> = −4.84 + 0.92·DSRI + 0.528·GMI + 0.404·AQI + 0.892·SGI + 0.115·DEPI − 0.172·SGAI + 4.679·TATA − 0.327·LVGI; screen threshold M &gt; −1.78.</p>
        <p><span className="num text-ink">Altman Z</span> = 1.2·WC/TA + 1.4·RE/TA + 3.3·EBIT/TA + 0.6·MVE/TL + 1.0·Sales/TA (zones &gt;2.99 / 1.81–2.99 / &lt;1.81). When no market snapshot exists (delisted issuers) the <span className="num text-ink">Z′</span> private-firm variant is used and labeled (0.717/0.847/3.107/0.420·book-equity/0.998; zones &gt;2.9 / 1.23–2.9 / &lt;1.23). Trend sparklines always use Z′ for cross-year consistency.</p>
        <p><span className="num text-ink">Accruals ratio</span> = (net income − CFO) / average total assets; watch &gt; +0.05, flag &gt; +0.10. <span className="num text-ink">DSO/DIO/DPO/CCC</span> on 365 days. <span className="num text-ink">Cash conversion</span> = CFO / net income.</p>
        <p className="text-faint">Restatement detection is best-effort (8-K Item 4.02 via the EDGAR submissions API) and can miss events disclosed by other means. MD&A text is pattern-extracted from the primary 10-K document and may be truncated; the source link is authoritative.</p>
      </div>
    </div>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="grid sm:grid-cols-[140px_1fr] gap-x-4 gap-y-0.5">
      <div className="num text-[11px] uppercase tracking-[0.12em] text-faint pt-0.5">{k}</div>
      <div className="text-dim">{children}</div>
    </div>
  );
}
