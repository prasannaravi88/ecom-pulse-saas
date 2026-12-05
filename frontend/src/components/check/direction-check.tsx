"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { CheckResult } from "@/components/check/check-result";
import { CsvDrop } from "@/components/check/csv-drop";
import type { Currency } from "@/lib/format";
import {
  compute,
  EMPTY_INPUTS,
  EXAMPLE_INPUTS,
  FOCUS_OPTIONS,
  parseInputs,
  type FieldKey,
  type Focus,
  type Inputs,
} from "@/lib/direction-check";

type FieldDef = { key: FieldKey; label: string; hint?: string; unit?: "money" | "pct" | "x"; optional?: boolean };

const SALES_ADS: FieldDef[] = [
  { key: "orders", label: "Orders placed", hint: "COD and prepaid, all of them" },
  { key: "sales", label: "Sales before discounts", unit: "money" },
  { key: "discounts", label: "Discounts given", unit: "money", optional: true },
  { key: "adSpend", label: "Ad spend", hint: "Meta, Google and anything else", unit: "money" },
  { key: "platformRoas", label: "ROAS your ads manager shows", unit: "x", optional: true },
  { key: "cpp", label: "Cost per purchase in ads manager", unit: "money", optional: true, hint: "Left blank, we use ad spend ÷ orders" },
];
const RETURNS: FieldDef[] = [
  { key: "rto", label: "Orders that came back (RTO)", unit: "pct", hint: "Share of shipped orders returned or refused", optional: true },
  { key: "codShare", label: "COD share of orders", unit: "pct", optional: true },
  { key: "refunds", label: "Refunds after delivery", unit: "money", optional: true },
];
const COSTS: FieldDef[] = [
  { key: "cogsPct", label: "Product cost", unit: "pct", hint: "As a share of selling price", optional: true },
  { key: "shipping", label: "Shipping per order", unit: "money", hint: "One way, as your courier bills it", optional: true },
  { key: "feesPct", label: "Payment and COD fees", unit: "pct", hint: "As a share of delivered sales", optional: true },
];
const PREV: FieldDef[] = [
  { key: "prevAdSpend", label: "Ad spend, last period", unit: "money" },
  { key: "prevOrders", label: "Orders, last period" },
  { key: "prevSales", label: "Sales before discounts, last period", unit: "money" },
];

const SYMBOL: Record<Currency, string> = { INR: "₹", USD: "$" };

export function DirectionCheck() {
  const [focus, setFocus] = useState<Focus>("profit");
  const [currency, setCurrency] = useState<Currency>("INR");
  const [inputs, setInputs] = useState<Inputs>(EMPTY_INPUTS);

  const { parsed, metrics } = useMemo(() => {
    const parsed = parseInputs(inputs);
    return { parsed, metrics: compute(parsed.v) };
  }, [inputs]);

  const set = (key: FieldKey, value: string) => setInputs((p) => ({ ...p, [key]: value }));
  const hasAny = Object.values(inputs).some((v) => v.trim());

  const renderField = (f: FieldDef) => {
    const error = parsed.errors[f.key];
    const id = `f-${f.key}`;
    return (
      <div key={f.key}>
        <label htmlFor={id} className="text-sm font-medium">
          {f.label}
          {f.optional && <span className="text-muted-foreground ml-1.5 text-xs font-normal">optional</span>}
        </label>
        <div
          className={`bg-card mt-1.5 flex h-11 items-center rounded-xl border px-3 focus-within:ring-2 focus-within:ring-ring ${
            error ? "border-risk" : "border-border focus-within:border-ring"
          }`}
        >
          {f.unit === "money" && <span className="text-muted-foreground mr-1.5 font-mono text-sm">{SYMBOL[currency]}</span>}
          <input
            id={id}
            inputMode="decimal"
            autoComplete="off"
            value={inputs[f.key]}
            onChange={(e) => set(f.key, e.target.value)}
            aria-invalid={!!error}
            aria-describedby={`${id}-d`}
            className="w-full min-w-0 bg-transparent font-mono text-base tabular-nums outline-none"
          />
          {f.unit === "pct" && <span className="text-muted-foreground ml-1.5 font-mono text-sm">%</span>}
          {f.unit === "x" && <span className="text-muted-foreground ml-1.5 font-mono text-sm">x</span>}
        </div>
        <p id={`${id}-d`} className={`mt-1 min-h-4 text-xs ${error ? "text-risk" : "text-muted-foreground"}`}>
          {error ?? f.hint ?? ""}
        </p>
      </div>
    );
  };

  const group = (title: string, fields: FieldDef[]) => (
    <fieldset className="mt-8">
      <legend className="text-muted-foreground mb-3 text-sm font-semibold">{title}</legend>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">{fields.map(renderField)}</div>
    </fieldset>
  );

  return (
    <div className="min-h-screen">
      <header className="border-border border-b">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4 sm:px-8">
          <span className="font-semibold">Ecom Pulse</span>
          <Link href="/" className="text-muted-foreground hover:text-foreground inline-flex min-h-11 items-center rounded text-sm underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            See the demo dashboard
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 pt-12 pb-24 sm:px-8 sm:pt-16">
        <div className="max-w-2xl">
          <h1 className="text-3xl leading-tight font-semibold text-balance sm:text-4xl">
            A directional read on your D2C unit economics
          </h1>
          <p className="text-muted-foreground mt-4 text-base leading-relaxed sm:text-lg">
            Pick what&apos;s bothering you, type in a month of headline numbers, and see where profit may be leaking and what
            to pull next. It runs in your browser. Nothing is uploaded or saved.
          </p>
        </div>

        <div className="mt-12 grid gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
          <div>
            <fieldset>
              <legend className="mb-3 text-lg font-semibold">What do you want to look at?</legend>
              <div className="border-border bg-card divide-y overflow-hidden rounded-2xl border">
                {FOCUS_OPTIONS.map((o) => (
                  <label
                    key={o.id}
                    className="has-[:checked]:bg-accent has-[:focus-visible]:ring-ring flex cursor-pointer gap-3 px-4 py-3.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset"
                  >
                    <input
                      type="radio"
                      name="focus"
                      value={o.id}
                      checked={focus === o.id}
                      onChange={() => setFocus(o.id)}
                      className="accent-primary mt-1 size-4 shrink-0"
                    />
                    <span>
                      <span className="block text-[15px] font-medium">{o.label}</span>
                      <span className="text-muted-foreground block text-sm">{o.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="mt-12 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">Your numbers</h2>
              <div className="flex items-center gap-2">
                <div role="group" aria-label="Currency" className="bg-muted flex rounded-xl p-0.5">
                  {(["INR", "USD"] as Currency[]).map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={currency === c}
                      onClick={() => setCurrency(c)}
                      className={`h-10 min-w-16 rounded-[10px] px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${
                        currency === c ? "bg-card shadow-sm" : "text-muted-foreground"
                      }`}
                    >
                      {SYMBOL[c]} {c}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <p className="text-muted-foreground mt-1 text-sm">
              One month or one quarter, as long as every number covers the same stretch. Orders, sales and ad spend are
              the minimum.
            </p>

            <div className="mt-5">
              <CsvDrop onLoad={(vals) => setInputs((p) => ({ ...p, ...vals }))} />
            </div>

            {group("Sales and ads", SALES_ADS)}
            {group("Returns and cash", RETURNS)}
            {group("Costs", COSTS)}

            <details className="mt-8">
              <summary className="text-muted-foreground inline-flex min-h-11 cursor-pointer items-center rounded text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                Last period, to see what changed (optional)
              </summary>
              <div className="mt-3 grid gap-x-4 gap-y-3 sm:grid-cols-2">{PREV.map(renderField)}</div>
            </details>

            <div className="mt-8 flex flex-wrap gap-4 text-sm">
              <button
                type="button"
                onClick={() => setInputs(EXAMPLE_INPUTS)}
                className="text-primary inline-flex min-h-11 items-center rounded underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                Fill in example numbers
              </button>
              {hasAny && (
                <button
                  type="button"
                  onClick={() => setInputs(EMPTY_INPUTS)}
                  className="text-muted-foreground inline-flex min-h-11 items-center rounded underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  Clear everything
                </button>
              )}
            </div>
          </div>

          <div aria-label="Your read" role="region">
            {metrics ? (
              <CheckResult m={metrics} focus={focus} currency={currency} inputs={inputs} />
            ) : (
              <div className="border-border rounded-3xl border border-dashed p-8">
                <h2 className="text-lg font-semibold">Your read shows up here</h2>
                <p className="text-muted-foreground mt-2 max-w-prose text-[15px] leading-relaxed">
                  Enter orders, sales and ad spend and you&apos;ll get a plain-English takeaway, the numbers behind it, and a
                  list of what to pull next. Each extra number you add, such as return rate, product cost or shipping,
                  sharpens it.
                </p>
                <p className="text-muted-foreground mt-3 text-sm">
                  The example numbers are made up, only so you can see how it reads.
                </p>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
