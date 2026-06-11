/**
 * Narrative-gap layer. One LLM call on the VISITOR'S OWN Anthropic key.
 *
 * Hard rules enforced by prompt + schema:
 *  - the model receives the real, engine-computed ratio panel and the real
 *    MD&A text; it NEVER computes a ratio — every number it may reference is
 *    already in its input;
 *  - output is gaps only, schema-validated, framed as diligence priorities,
 *    never fraud accusations.
 *
 * Key handling: the key lives in React state only, is never written to
 * localStorage/sessionStorage/cookies, and is sent nowhere except
 * api.anthropic.com (via the official SDK with dangerouslyAllowBrowser).
 */
import Anthropic from "@anthropic-ai/sdk";
import type { Panel } from "../engine/types";

export const PATTERNS = [
  "channel_stuffing",
  "premature_revenue_recognition",
  "capitalized_expenses",
  "related_party_transactions",
  "inventory_obsolescence_hiding",
  "receivables_quality_deterioration",
  "off_balance_sheet_concealment",
  "cookie_jar_reserves",
  "round_tripping",
  "none",
] as const;

export interface Gap {
  gap_id: string;
  metric_trend: string;
  contradictory_management_claim: {
    quote: string;
    context: string;
    source: string;
    date: string;
  };
  flag_strength: number;
  pattern_consistent_with: (typeof PATTERNS)[number];
  recommended_diligence_step: string;
}

export interface GapAnalysis {
  ticker?: string;
  precomputed?: boolean;
  generatedAt?: string;
  method?: string;
  gaps: Gap[];
  composite_screen_score: number;
  composite_note: string;
}

const SCHEMA = {
  type: "object",
  properties: {
    gaps: {
      type: "array",
      items: {
        type: "object",
        properties: {
          gap_id: { type: "string" },
          metric_trend: { type: "string" },
          contradictory_management_claim: {
            type: "object",
            properties: {
              quote: { type: "string" },
              context: { type: "string" },
              source: { type: "string" },
              date: { type: "string" },
            },
            required: ["quote", "context", "source", "date"],
            additionalProperties: false,
          },
          flag_strength: { type: "integer", enum: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
          pattern_consistent_with: { type: "string", enum: [...PATTERNS] },
          recommended_diligence_step: { type: "string" },
        },
        required: [
          "gap_id", "metric_trend", "contradictory_management_claim",
          "flag_strength", "pattern_consistent_with", "recommended_diligence_step",
        ],
        additionalProperties: false,
      },
    },
    composite_screen_score: { type: "integer", enum: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
    composite_note: { type: "string" },
  },
  required: ["gaps", "composite_screen_score", "composite_note"],
  additionalProperties: false,
} as const;

const SYSTEM = `You are the narrative-gap layer of a forensic accounting SCREEN. You receive (a) a quantitative ratio panel that was computed deterministically from SEC XBRL filings and (b) real management commentary (MD&A or transcript text). Your only job is to find gaps where the commentary's claims sit against the direction or magnitude of the computed numbers.

Hard rules:
- NEVER compute, estimate, or adjust any ratio or figure. Every number you mention must appear verbatim in the panel you were given.
- Quotes must be verbatim substrings of the provided commentary, under 15 words, with surrounding context, source and date.
- flag_strength is a 1-10 DILIGENCE PRIORITY, not a probability of fraud.
- Only flag genuine inconsistencies. If management's explanation is a legitimate business explanation consistent with the numbers, do not flag it. Return an empty gaps array if nothing qualifies.
- composite_screen_score is labeled a screen, not a verdict. composite_note is one paragraph for a PM with 30 seconds, framed strictly as hypotheses requiring confirmation — red flags and diligence questions, never accusations of fraud.
Skeptical but precise.`;

function panelSummary(panel: Panel): string {
  const lines: string[] = [];
  for (const m of panel.metrics) {
    lines.push(
      `${m.name} [${m.formula}] series: ${m.series
        .map((s) => `FY${s.fy}=${s.value == null ? "null" : s.value.toFixed(2)}`)
        .join(", ")} | threshold: ${m.thresholdNote}${m.note ? ` | note: ${m.note}` : ""}`
    );
  }
  lines.push(
    `Beneish M-Score series: ${panel.beneish.series.map((s) => `FY${s.fy}=${s.value?.toFixed(2) ?? "null"}`).join(", ")} (flag if > -1.78)`
  );
  lines.push(
    `Altman ${panel.altman.variant === "original" ? "Z" : "Z'"} FY${panel.altman.fy}: ${panel.altman.score?.toFixed(2) ?? "null"} zone=${panel.altman.zone}`
  );
  lines.push(`Engine red flags: ${panel.flags.map((f) => `[${f.severity}/${f.strength}] ${f.title}`).join(" ; ") || "none"}`);
  return lines.join("\n");
}

function validate(obj: any): GapAnalysis {
  if (!obj || !Array.isArray(obj.gaps)) throw new Error("schema: gaps missing");
  if (typeof obj.composite_screen_score !== "number" || obj.composite_screen_score < 1 || obj.composite_screen_score > 10)
    throw new Error("schema: composite_screen_score invalid");
  if (typeof obj.composite_note !== "string" || !obj.composite_note) throw new Error("schema: composite_note missing");
  for (const g of obj.gaps) {
    if (!g.gap_id || !g.metric_trend || !g.recommended_diligence_step) throw new Error("schema: gap fields missing");
    const c = g.contradictory_management_claim;
    if (!c || !c.quote || !c.context || !c.source || !c.date) throw new Error("schema: claim fields missing");
    if (typeof g.flag_strength !== "number" || g.flag_strength < 1 || g.flag_strength > 10) throw new Error("schema: flag_strength invalid");
    if (!PATTERNS.includes(g.pattern_consistent_with)) throw new Error("schema: pattern invalid");
  }
  return obj as GapAnalysis;
}

export async function analyzeNarrativeGaps(opts: {
  apiKey: string;
  panel: Panel;
  commentary: string;
  commentaryLabel: string; // e.g. "FY2025 10-K Item 7 MD&A (filed 2026-02-…)"
}): Promise<GapAnalysis> {
  const client = new Anthropic({ apiKey: opts.apiKey, dangerouslyAllowBrowser: true });

  const user = `COMPUTED RATIO PANEL (deterministic, from SEC EDGAR XBRL — the only numbers you may reference):
${panelSummary(opts.panel)}

MANAGEMENT COMMENTARY (${opts.commentaryLabel}):
"""
${opts.commentary.slice(0, 60000)}
"""

Return the narrative gaps as JSON per the schema.`;

  // Note on determinism: the prompt asked-for behavior is temperature-0-like;
  // the current default model (claude-opus-4-8) removed sampling parameters
  // entirely, so the request carries none — output is constrained by the
  // JSON schema instead.
  const request = () =>
    client.messages.create({
      model: "claude-opus-4-8",
      max_tokens: 4096,
      system: SYSTEM,
      output_config: { format: { type: "json_schema", schema: SCHEMA as any } },
      messages: [{ role: "user", content: user }],
    } as any);

  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res: any = await request();
      const text = res.content.find((b: any) => b.type === "text")?.text ?? "";
      return validate(JSON.parse(text));
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}
