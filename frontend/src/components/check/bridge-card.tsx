"use client";

import { motion, useReducedMotion } from "framer-motion";
import { ChevronDown } from "lucide-react";

import { formatMoney, formatPct, formatRatio, type Currency } from "@/lib/format";
import { buildHeadline, buildReads, type Focus, type Metrics, type Read } from "@/lib/direction-check";

const TONE: Record<Read["tone"], { label: string; cls: string }> = {
  watch: { label: "Worth a look", cls: "text-risk" },
  fine: { label: "Looks okay", cls: "text-positive" },
  context: { label: "For context", cls: "text-muted-foreground" },
};

type Step = {
  id: string;
  label: string;
  sub?: string;
  value?: number;
  tone: string;
  missing?: string;
};

type Props = {
  m: Metrics | null;
  focus: Focus;
  currency: Currency;
  onAdd: (fieldId: string) => void;
};

export function BridgeCard({ m, focus, currency, onAdd }: Props) {
  const reduce = useReducedMotion();
  const big = (n: number) => formatMoney(n, currency, true);
  const per = (n: number) => formatMoney(n, currency, false);

  const steps: Step[] = [
    {
      id: "booked",
      label: "Booked orders",
      sub: m ? (m.platformRoas !== undefined ? `Ads manager ROAS ${formatRatio(m.platformRoas)}` : `ROAS ${formatRatio(m.orderedRoas)}`) : "ROAS",
      value: m?.afterDiscount,
      tone: "bg-primary/70",
    },
    {
      id: "delivered",
      label: "Delivered and kept",
      sub: m ? `Delivered ROAS ${formatRatio(m.deliveredRoas)}` : "Delivered ROAS",
      value: m?.net,
      tone: "bg-primary/85",
      missing: m && !m.has.rto ? "Add return rate" : undefined,
    },
    {
      id: "cm1",
      label: "CM1, after product cost",
      sub: m?.cm1Pct !== undefined ? `${formatPct(m.cm1Pct, 1)} of delivered` : undefined,
      value: m?.cm1,
      tone: "bg-primary",
      missing: m && !m.has.cogs ? "Add product cost" : undefined,
    },
    {
      id: "cm2",
      label: "CM2, after shipping, fees and ads",
      sub: m?.cm2Pct !== undefined ? `${formatPct(m.cm2Pct, 1)} of delivered` : undefined,
      value: m?.cm2,
      tone: m?.cm2 !== undefined && m.cm2 < 0 ? "bg-risk" : "bg-positive",
      missing: m && m.has.cogs && !m.has.shipping ? "Add shipping per order" : undefined,
    },
  ];

  const max = m ? Math.max(m.afterDiscount, 1) : 1;
  const drop = (i: number): string | undefined => {
    if (!m) return undefined;
    if (i === 1 && m.has.rto) return `${big(m.afterDiscount - m.net)} lost to returns and refunds`;
    if (i === 1 && m.refunds > 0) return `${big(m.afterDiscount - m.net)} lost to refunds`;
    if (i === 2 && m.cm1 !== undefined) return `${big(m.net - m.cm1)} product cost`;
    if (i === 3 && m.cm1 !== undefined && m.cm2 !== undefined) return `${big(m.cm1 - m.cm2)} shipping, fees and ads`;
    return undefined;
  };

  const reads = m ? buildReads(m, focus, currency) : [];
  const fieldFor: Record<string, string> = { delivered: "f-rto", cm1: "f-cogsPct", cm2: "f-shipping" };

  return (
    <section aria-labelledby="bridge-h" className="border-border bg-card rounded-2xl border p-5 sm:p-6">
      <p className="text-muted-foreground text-sm font-medium">Directional takeaway</p>
      <h2 id="bridge-h" className="mt-1.5 text-lg leading-snug font-semibold text-balance sm:text-xl">
        {m ? buildHeadline(m, focus, currency) : "Enter revenue, order value and ad spend to see where the money goes."}
      </h2>

      <div className="mt-6">
        <h3 className="text-sm font-semibold">From ROAS to what you keep</h3>
        <ol className="mt-3 space-y-1">
          {steps.map((s, i) => {
            const negative = (s.value ?? 0) < 0;
            const width = s.value === undefined ? 0 : Math.min(Math.max((Math.abs(s.value) / max) * 100, 1.5), 100);
            const d = drop(i);
            return (
              <li key={s.id}>
                {i > 0 && (
                  <p className="text-muted-foreground ml-1 py-1 text-xs before:mr-1.5 before:content-['↓']">
                    {d ?? " "}
                  </p>
                )}
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3">
                  <p className="text-sm font-medium">{s.label}</p>
                  <p className="font-mono text-sm font-medium tabular-nums">
                    {s.value === undefined ? "—" : `${negative ? "−" : ""}${big(Math.abs(s.value))}`}
                  </p>
                </div>
                <div className="bg-muted mt-1.5 h-3 overflow-hidden rounded-full" role="img" aria-label={`${s.label}: ${s.value === undefined ? "not available yet" : big(s.value)}`}>
                  {s.value !== undefined && (
                    <motion.div
                      className={`h-full rounded-full ${s.tone}`}
                      initial={{ width: 0 }}
                      animate={{ width: `${width}%` }}
                      transition={{ duration: reduce ? 0 : 0.45, ease: "easeOut" }}
                    />
                  )}
                </div>
                <div className="mt-1 flex min-h-5 items-center justify-between gap-3 text-xs">
                  <span className="text-muted-foreground">{s.sub ?? ""}</span>
                  {s.missing && (
                    <button
                      type="button"
                      onClick={() => onAdd(fieldFor[s.id])}
                      className="text-primary min-h-11 rounded px-1 underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      {s.missing}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      <div className="border-border mt-6 border-t pt-5">
        <h3 className="text-sm font-semibold">True CAC</h3>
        {m?.trueCac !== undefined && m.rto !== undefined ? (
          <div className="mt-2">
            <p className="font-mono text-sm tabular-nums">
              {per(m.cpp)} <span className="text-muted-foreground">÷</span> (1 <span className="text-muted-foreground">−</span>{" "}
              {formatPct(m.rto, 0)}) <span className="text-muted-foreground">=</span>{" "}
              <span className="text-lg font-semibold">{per(m.trueCac)}</span>
            </p>
            <p className="text-muted-foreground mt-1.5 text-sm leading-relaxed">
              Cost per purchase{m.has.cpp ? "" : " (ad spend ÷ orders)"} divided by the share of orders that arrive. Each
              delivered order costs {Math.round((m.trueCac / m.cpp - 1) * 100)}% more than the ads manager suggests.
            </p>
          </div>
        ) : (
          <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
            Cost per purchase ÷ (1 − RTO%). Add your return rate to see what a delivered order costs.
          </p>
        )}
        {!(m?.trueCac !== undefined && m.rto !== undefined) && (
          <button
            type="button"
            onClick={() => onAdd("f-rto")}
            className="text-primary -ml-1 min-h-11 rounded px-1 text-sm underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Add your return rate
          </button>
        )}
      </div>

      {reads.length > 0 && (
        <details className="group border-border mt-5 border-t pt-4">
          <summary className="hover:text-foreground flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <span>All findings ({reads.length}), with the maths</span>
            <ChevronDown className="text-muted-foreground size-4 shrink-0 transition-transform motion-reduce:transition-none group-open:rotate-180" aria-hidden />
          </summary>
          <ul className="mt-2 space-y-5">
            {reads.map((r) => (
              <li key={r.id}>
                <p className={`text-xs font-semibold ${TONE[r.tone].cls}`}>{TONE[r.tone].label}</p>
                <h4 className="mt-0.5 text-sm font-semibold">{r.title}</h4>
                <p className="text-foreground/90 mt-1 text-sm leading-relaxed">{r.body}</p>
                {r.math && <p className="text-muted-foreground mt-1 font-mono text-xs leading-relaxed">{r.math}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
