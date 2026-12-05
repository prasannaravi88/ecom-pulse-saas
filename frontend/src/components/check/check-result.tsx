"use client";

import { useState } from "react";

import { formatMoney, formatPct, formatRatio, type Currency } from "@/lib/format";
import {
  buildChecklist,
  buildHeadline,
  buildReads,
  buildUnconfirmed,
  FORMULA_NOTES,
  type Focus,
  type Inputs,
  type Metrics,
  type Read,
  FOCUS_OPTIONS,
  snapshotText,
} from "@/lib/direction-check";

const TONE: Record<Read["tone"], { label: string; cls: string }> = {
  watch: { label: "Worth a look", cls: "text-risk" },
  fine: { label: "Looks okay", cls: "text-positive" },
  context: { label: "For context", cls: "text-muted-foreground" },
};

type Props = { m: Metrics; focus: Focus; currency: Currency; inputs: Inputs };

export function CheckResult({ m, focus, currency, inputs }: Props) {
  const reads = buildReads(m, focus, currency);
  const headline = buildHeadline(m, focus, currency);
  const checklist = buildChecklist(focus);
  const unconfirmed = buildUnconfirmed(m);

  const money = (n: number) => formatMoney(n, currency, false);
  const big = (n: number) => formatMoney(n, currency, true);

  const rows: { label: string; value: string; note?: string; bad?: boolean }[] = [];
  if (m.platformRoas !== undefined) rows.push({ label: "ROAS in your ads manager", value: formatRatio(m.platformRoas) });
  rows.push({
    label: "Delivered ROAS",
    value: formatRatio(m.deliveredRoas),
    note: m.has.rto ? "after returns and refunds" : "return rate missing",
  });
  rows.push({ label: "Cost per purchase", value: money(m.cpp) });
  if (m.trueCac !== undefined) rows.push({ label: "True CAC", value: money(m.trueCac), note: "per delivered order" });
  if (m.cm1 !== undefined && m.cm1Pct !== undefined) rows.push({ label: "CM1", value: `${big(m.cm1)} · ${formatPct(m.cm1Pct, 1)}` });
  if (m.cm2 !== undefined && m.cm2Pct !== undefined)
    rows.push({ label: "CM2", value: `${big(m.cm2)} · ${formatPct(m.cm2Pct, 1)}`, bad: m.cm2 < 0 });
  if (m.breakEvenRoas !== undefined)
    rows.push({ label: "Break-even delivered ROAS", value: formatRatio(m.breakEvenRoas), bad: m.deliveredRoas < m.breakEvenRoas });

  return (
    <div className="space-y-12">
      <section aria-labelledby="takeaway-h">
        <p className="text-muted-foreground text-sm font-medium">Directional takeaway</p>
        <h2 id="takeaway-h" className="mt-2 text-xl leading-snug font-semibold text-balance sm:text-2xl">
          {headline}
        </h2>
        <dl className="border-border mt-6 divide-y rounded-2xl border bg-card">
          {rows.map((r) => (
            <div key={r.label} className="flex items-baseline justify-between gap-4 px-4 py-2.5 text-sm">
              <dt className="text-muted-foreground">
                {r.label}
                {r.note && <span className="ml-1.5 text-xs">({r.note})</span>}
              </dt>
              <dd className={`font-mono font-medium tabular-nums ${r.bad ? "text-risk" : ""}`}>{r.value}</dd>
            </div>
          ))}
        </dl>
        <ul className="mt-8 space-y-6">
          {reads.map((r) => (
            <li key={r.id}>
              <p className={`text-xs font-semibold ${TONE[r.tone].cls}`}>{TONE[r.tone].label}</p>
              <h3 className="mt-0.5 font-semibold">{r.title}</h3>
              <p className="text-foreground/90 mt-1 text-[15px] leading-relaxed">{r.body}</p>
              {r.math && <p className="text-muted-foreground mt-1.5 font-mono text-xs leading-relaxed">{r.math}</p>}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="checklist-h">
        <h2 id="checklist-h" className="text-lg font-semibold">
          What to pull next
        </h2>
        <p className="text-muted-foreground mt-1 text-sm">Ordered for what you picked. Most of it is one export from your courier, store or ad account.</p>
        <ol className="mt-5 space-y-4">
          {checklist.map((c, i) => (
            <li key={c.id} className="flex gap-3">
              <span className="text-muted-foreground w-5 shrink-0 pt-0.5 font-mono text-sm tabular-nums">{i + 1}.</span>
              <div>
                <p className="font-medium">{c.title}</p>
                <p className="text-muted-foreground mt-0.5 text-sm leading-relaxed">{c.why}</p>
              </div>
            </li>
          ))}
        </ol>

        <div className="bg-muted mt-8 rounded-2xl p-5">
          <h3 className="text-sm font-semibold">What these numbers can&apos;t confirm yet</h3>
          <ul className="text-muted-foreground mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed">
            {unconfirmed.map((u) => (
              <li key={u}>{u}</li>
            ))}
          </ul>
        </div>
      </section>

      <NextStep inputs={inputs} currency={currency} focus={focus} />

      <details className="text-sm">
        <summary className="text-muted-foreground inline-flex min-h-11 cursor-pointer items-center rounded font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          How this is worked out
        </summary>
        <ul className="text-muted-foreground mt-3 list-disc space-y-1.5 pl-5 leading-relaxed">
          {FORMULA_NOTES.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
        <p className="text-muted-foreground mt-3 leading-relaxed">
          This is a directional read built only from the numbers you typed in. It points at where to look. It doesn&apos;t
          replace your order-level data.
        </p>
      </details>
    </div>
  );
}

function NextStep({ inputs, currency, focus }: { inputs: Inputs; currency: Currency; focus: Focus }) {
  const email = process.env.NEXT_PUBLIC_CONTACT_EMAIL;
  const [copied, setCopied] = useState(false);
  const focusLabel = FOCUS_OPTIONS.find((o) => o.id === focus)?.label ?? "";
  const snapshot = snapshotText(inputs, currency, focusLabel);

  const mail = (subject: string, intro: string) =>
    email ? `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(`${intro}\n\n${snapshot}`)}` : undefined;

  const audit = mail("D2C Growth & Unit-Economics Audit", "I'd like to know more about a fixed-scope audit.");
  const teardown = mail("Snapshot for a teardown", "Here's a quick snapshot of our numbers.");

  async function copy() {
    try {
      await navigator.clipboard.writeText(snapshot);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const primary =
    "inline-flex h-11 items-center justify-center rounded-xl px-5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

  return (
    <section aria-labelledby="next-h" className="border-border rounded-3xl border bg-card p-6 sm:p-8">
      <h2 id="next-h" className="text-lg font-semibold">
        If you want this checked against your real data
      </h2>
      <p className="text-muted-foreground mt-2 max-w-prose text-[15px] leading-relaxed">
        A fixed-scope D2C Growth &amp; Unit-Economics Audit, with scope agreed before any work starts. Or, if you&apos;d
        rather start smaller, send a snapshot and get a short written read on what to check first. No call needed for
        either.
      </p>
      <div className="mt-5 flex flex-wrap gap-3">
        {email ? (
          <>
            <a href={audit} className={`${primary} bg-primary text-primary-foreground hover:bg-primary/90`}>
              Request a fixed-scope audit
            </a>
            <a href={teardown} className={`${primary} border-border border hover:bg-muted`}>
              Send a snapshot for a teardown
            </a>
          </>
        ) : (
          <button type="button" onClick={copy} className={`${primary} bg-primary text-primary-foreground hover:bg-primary/90`}>
            {copied ? "Snapshot copied" : "Copy my snapshot"}
          </button>
        )}
      </div>
      <p className="text-muted-foreground mt-3 text-xs">
        Nothing is sent until you press send in your own email. {!email && "Paste the copied snapshot into a message to us."}
      </p>
    </section>
  );
}
