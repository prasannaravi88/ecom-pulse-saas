"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { Rca, RcaFunnelStep, RcaTechnical } from "@/lib/api";
import { cn } from "@/lib/utils";

const pctChange = (v: number | null) => (v == null ? "" : `${v > 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(1)}%`);

export function CheckId({ id, fired = false }: { id: string; fired?: boolean }) {
  return (
    <span className={cn("inline-block rounded border px-1.5 py-px font-mono text-[11px] leading-snug",
                        fired ? "border-risk/40 bg-risk/5 text-risk" : "text-muted-foreground")}>
      {id}
    </span>
  );
}

/** Raw API fields, report names and UI paths: collapsed so the default reading stays in business language. */
function TechnicalReference({ t }: { t: RcaTechnical }) {
  return (
    <details className="text-muted-foreground mt-1.5 text-[11px]">
      <summary className="hover:text-foreground focus-visible:ring-ring/50 w-fit cursor-pointer rounded outline-none focus-visible:ring-2">
        Technical / API reference
      </summary>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
        <dt>Where in the UI</dt><dd>{t.ui_path}</dd>
        <dt>Source</dt><dd>{t.source_system}</dd>
        <dt>Report</dt><dd className="font-mono [overflow-wrap:anywhere]">{t.report_resource}</dd>
        <dt>Fields</dt><dd className="font-mono [overflow-wrap:anywhere]">{t.api_fields}</dd>
        <dt>Workbook red flag</dt><dd>{t.workbook_red_flag}</dd>
      </dl>
    </details>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h4 className="text-muted-foreground mt-4 mb-1.5 text-[11px] font-medium tracking-wide uppercase">{children}</h4>;
}

const STATUS_LABEL: Record<RcaFunnelStep["status"], string> = {
  ok: "ok", broken: "broken", unmeasured: "no data", no_baseline: "no baseline",
};

export function RcaPanel({ rca }: { rca: Rca }) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(rca.copy_text);
      setCopied(true); setCopyFailed(false);
    } catch {
      setCopied(false); setCopyFailed(true);
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { setCopied(false); setCopyFailed(false); }, 2500);
  }

  const wm = rca.what_moved;
  const m = rca.mix_vs_rate;
  return (
    <section aria-label="RCA summary" className="mt-3 border-t pt-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-muted-foreground text-[11px] font-medium tracking-wide uppercase">What moved</div>
          <p className="mt-0.5 text-[13px] font-medium">{wm.headline}</p>
          <p className="text-muted-foreground mt-0.5 text-[12px]">
            {wm.platform} › {wm.campaign_type}{wm.campaign_name ? ` › ${wm.campaign_name}` : ""}
          </p>
          <p className="text-muted-foreground text-[12px]">{wm.comparison_basis}</p>
        </div>
        <button type="button" onClick={copy}
                className="hover:bg-accent focus-visible:ring-ring/50 flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs outline-none focus-visible:ring-2">
          {copied ? <Check className="text-positive size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
          Copy RCA summary
        </button>
      </div>
      <p role="status" aria-live="polite" className={cn("text-[11px]", copyFailed ? "text-risk" : "text-positive", !copied && !copyFailed && "sr-only")}>
        {copied ? "Copied to clipboard." : copyFailed ? "Couldn't copy. Select the text manually." : ""}
      </p>

      <Heading>Funnel chain, first break flagged</Heading>
      <ol className="divide-y overflow-hidden rounded-md border text-[12px]">
        {rca.funnel.map((s) => (
          <li key={s.step} className={cn("flex items-baseline gap-2 px-2.5 py-1.5", s.first_broken && "bg-risk/5")}>
            <span className="text-muted-foreground num w-4 shrink-0 text-right">{s.order}</span>
            <span className={cn("min-w-0 flex-1", s.status === "unmeasured" && "text-muted-foreground")}>
              {s.label}
              {s.first_broken && <span className="text-risk ml-1.5 font-medium">first broken step</span>}
            </span>
            {s.current_text && <span className="num text-muted-foreground hidden sm:inline">{s.baseline_text} → {s.current_text}</span>}
            <span className="num w-14 shrink-0 text-right">{pctChange(s.change_pct)}</span>
            <span className={cn("w-16 shrink-0 text-right text-[11px]",
                                s.status === "broken" ? "text-risk font-medium" : "text-muted-foreground")}>
              {STATUS_LABEL[s.status]}
            </span>
          </li>
        ))}
      </ol>

      <Heading>Root cause</Heading>
      {wm.first_broken_step && <p className="text-muted-foreground mb-1 text-[12px]">Narrowed to {rca.root_cause.narrowed_to}</p>}
      <p className="text-[13px] leading-relaxed">{rca.root_cause.primary}</p>

      <Heading>What fired ({rca.fired_checks.length})</Heading>
      {rca.fired_checks.length === 0 ? (
        <p className="text-muted-foreground text-[12px]">No automatic check fired.</p>
      ) : (
        <ul className="space-y-3">
          {rca.fired_checks.map((f) => (
            <li key={f.check_id} className="text-[12.5px] leading-snug">
              <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                <CheckId id={f.check_id} fired />
                <span className="font-medium">{f.title}</span>
              </div>
              <p className="mt-0.5">{f.evidence}</p>
              <p className="text-muted-foreground mt-0.5"><span className="font-medium">Why it matters:</span> {f.why}</p>
              <TechnicalReference t={f.technical} />
            </li>
          ))}
        </ul>
      )}

      {m && (
        <div className="mt-4 rounded-md border p-3" role="group" aria-label="Budget move or performance change">
          <div className="text-muted-foreground text-[11px] font-medium tracking-wide uppercase">Budget move or performance change? · {m.metric}</div>
          <p className="mt-1 text-[13px]">{m.explanation[0]}</p>
          <dl className="mt-2 grid grid-cols-2 gap-px overflow-hidden rounded border bg-border text-[12px]">
            <div className={cn("bg-card p-2", m.verdict === "mix" && "ring-1 ring-inset ring-foreground/40")}>
              <dt className="text-muted-foreground">Budget moved between {m.grain}s</dt>
              <dd className="num text-sm font-semibold">{m.mix_display}</dd>
            </div>
            <div className={cn("bg-card p-2", m.verdict === "rate" && "ring-1 ring-inset ring-foreground/40")}>
              <dt className="text-muted-foreground">Performance changed inside {m.grain}s</dt>
              <dd className="num text-sm font-semibold">{m.rate_display}</dd>
            </div>
          </dl>
          <p className="mt-2 text-[12.5px] font-medium">{m.reading}</p>
          {m.explanation.slice(3).map((line) => <p key={line} className="text-muted-foreground mt-1 text-[12px]">{line}</p>)}
        </div>
      )}

      <Heading>Ruled out ({rca.ruled_out.length})</Heading>
      <details className="text-[12px]">
        <summary className="focus-visible:ring-ring/50 cursor-pointer rounded outline-none focus-visible:ring-2">
          <span className="inline-flex flex-wrap gap-1 align-middle">
            {rca.ruled_out.map((r) => <CheckId key={r.check_id} id={r.check_id} />)}
          </span>
        </summary>
        <ul className="mt-2 space-y-1.5">
          {rca.ruled_out.map((r) => (
            <li key={r.check_id}><CheckId id={r.check_id} /> <span className="font-medium">{r.title}</span> <span className="text-muted-foreground">{r.evidence}</span></li>
          ))}
        </ul>
        {rca.not_measurable.length > 0 && (
          <p className="text-muted-foreground mt-2">
            Can&apos;t be checked from Ecom Pulse data: {rca.not_measurable.map((n) => n.title).join(" · ")}
          </p>
        )}
      </details>

      <Heading>Check these in your accounts</Heading>
      <ol className="space-y-2 text-[12.5px] leading-snug">
        {rca.verification_checklist.map((c) => (
          <li key={c.check_id} className="rounded-md border p-2.5">
            <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
              <CheckId id={c.check_id} />
              <span className="font-medium">{c.title}</span>
            </div>
            <p className="text-muted-foreground mt-1"><span className="font-medium">Why it matters:</span> {c.why}</p>
            {c.look_for && <p className="mt-1"><span className="font-medium">Look for:</span> {c.look_for}</p>}
            <p className="text-muted-foreground mt-1">Open: {c.tool}</p>
            <TechnicalReference t={c.technical} />
          </li>
        ))}
      </ol>

      <Heading>Next 72 hours</Heading>
      <ol className="space-y-2.5 text-[12.5px] leading-snug">
        {rca.action_plan.map((p) => (
          <li key={p.n} className="flex gap-2">
            <span className="num text-muted-foreground w-4 shrink-0 text-right">{p.n}</span>
            <span className="min-w-0 flex-1">
              {p.action}
              <span className="text-muted-foreground mt-0.5 block text-[12px]">Because: {p.because}</span>
            </span>
            <span className="text-muted-foreground shrink-0 text-right text-[11px]">{p.owner}<br />{p.target}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
