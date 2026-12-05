"use client";

import { Check, ChevronDown, Circle } from "lucide-react";

import { NextStep } from "@/components/check/cta";
import type { Currency } from "@/lib/format";
import {
  buildChecklist,
  buildFirstStep,
  buildReadiness,
  buildUnconfirmed,
  type Focus,
  type Inputs,
  type Metrics,
} from "@/lib/direction-check";

type Props = { m: Metrics | null; focus: Focus; currency: Currency; inputs: Inputs };

export function ReadinessCard({ m, focus, currency, inputs }: Props) {
  const readiness = buildReadiness(inputs);
  const have = readiness.filter((r) => r.have).length;
  const pull = buildChecklist(focus).slice(0, 4);
  const step = buildFirstStep(m, focus);
  const unconfirmed = m ? buildUnconfirmed(m) : [];

  return (
    <section aria-labelledby="ready-h" className="border-border bg-card rounded-2xl border p-5 sm:p-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="ready-h" className="text-lg font-semibold">
          Data readiness
        </h2>
        <p className="text-muted-foreground font-mono text-sm tabular-nums">
          {have} of {readiness.length}
        </p>
      </div>
      <div className="bg-muted mt-3 h-1.5 overflow-hidden rounded-full" role="progressbar" aria-valuemin={0} aria-valuemax={readiness.length} aria-valuenow={have} aria-label="Data readiness">
        <div className="bg-positive h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${(have / readiness.length) * 100}%` }} />
      </div>
      <ul className="mt-4 space-y-1.5">
        {readiness.map((r) => (
          <li key={r.id} className="flex items-center gap-2.5 text-sm">
            {r.have ? <Check className="text-positive size-4 shrink-0" aria-hidden /> : <Circle className="text-muted-foreground size-4 shrink-0" aria-hidden />}
            <span className={r.have ? "" : "text-muted-foreground"}>{r.label}</span>
            <span className="sr-only">{r.have ? "added" : "not added yet"}</span>
          </li>
        ))}
      </ul>

      <div className="bg-accent mt-6 rounded-xl p-4">
        <p className="text-accent-foreground text-xs font-semibold">First diagnostic step</p>
        <p className="mt-1 font-semibold">{step.title}</p>
        <p className="text-foreground/90 mt-1 text-sm leading-relaxed">{step.body}</p>
      </div>

      <div className="mt-6">
        <h3 className="text-sm font-semibold">Pull next</h3>
        <ol className="mt-3 space-y-3">
          {pull.map((c, i) => (
            <li key={c.id} className="flex gap-3">
              <span className="text-muted-foreground w-4 shrink-0 font-mono text-sm tabular-nums">{i + 1}.</span>
              <div>
                <p className="text-sm font-medium">{c.title}</p>
                <p className="text-muted-foreground mt-0.5 text-sm leading-relaxed">{c.why}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>

      {unconfirmed.length > 0 && (
        <details className="group mt-5">
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <span>What these numbers can’t confirm yet</span>
            <ChevronDown className="text-muted-foreground size-4 shrink-0 transition-transform motion-reduce:transition-none group-open:rotate-180" aria-hidden />
          </summary>
          <ul className="text-muted-foreground mt-1 list-disc space-y-1.5 pl-5 text-sm leading-relaxed">
            {unconfirmed.map((u) => (
              <li key={u}>{u}</li>
            ))}
          </ul>
        </details>
      )}

      <div className="border-border mt-6 border-t pt-6">
        <NextStep inputs={inputs} currency={currency} focus={focus} />
      </div>
    </section>
  );
}
