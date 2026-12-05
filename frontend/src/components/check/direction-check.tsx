"use client";

import { MotionConfig } from "framer-motion";
import { ChevronDown, LayoutDashboard, Megaphone, PackageX, Rocket, Scale, ShoppingBag, Truck, TrendingUp, Wallet, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { BridgeCard } from "@/components/check/bridge-card";
import { CsvPill } from "@/components/check/csv-pill";
import { NumberField, SYMBOL, type Unit } from "@/components/check/field";
import { ReadinessCard } from "@/components/check/readiness-card";
import { Reveal } from "@/components/check/reveal";
import { ThemeToggle } from "@/components/check/theme-toggle";
import { formatInt, type Currency } from "@/lib/format";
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

const PRESETS: { id: Focus; label: string; Icon: LucideIcon }[] = [
  { id: "profit", label: "Profit / CM2 tight", Icon: Scale },
  { id: "cod", label: "RTO / COD drag", Icon: PackageX },
  { id: "efficiency", label: "Ad efficiency slipped", Icon: Megaphone },
  { id: "scaling", label: "Scaling payback", Icon: Rocket },
];

type RefineField = { key: FieldKey; label: string; unit: Unit; hint?: string };
const REFINE: RefineField[] = [
  { key: "rto", label: "Orders that came back (RTO)", unit: "pct", hint: "Share of shipped orders" },
  { key: "cogsPct", label: "Product cost", unit: "pct", hint: "Share of selling price" },
  { key: "shipping", label: "Shipping per order", unit: "money", hint: "One way, as billed" },
  { key: "feesPct", label: "Payment and COD fees", unit: "pct", hint: "Share of delivered sales" },
  { key: "discounts", label: "Discounts given", unit: "money" },
  { key: "refunds", label: "Refunds after delivery", unit: "money" },
  { key: "platformRoas", label: "ROAS in ads manager", unit: "x" },
  { key: "cpp", label: "Cost per purchase in ads manager", unit: "money", hint: "Blank: ad spend ÷ orders" },
  { key: "prevAdSpend", label: "Ad spend, last period", unit: "money" },
  { key: "prevOrders", label: "Orders, last period", unit: "none" },
  { key: "prevSales", label: "Sales, last period", unit: "money" },
];

export function DirectionCheck() {
  const [focus, setFocus] = useState<Focus>("profit");
  const [currency, setCurrency] = useState<Currency>("INR");
  const [inputs, setInputs] = useState<Inputs>(EMPTY_INPUTS);
  const [refineOpen, setRefineOpen] = useState(false);

  const { parsed, metrics } = useMemo(() => {
    const parsed = parseInputs(inputs);
    return { parsed, metrics: compute(parsed.v) };
  }, [inputs]);

  const set = (key: FieldKey, value: string) => setInputs((p) => ({ ...p, [key]: value }));
  const hasAny = Object.values(inputs).some((v) => v.trim());
  const refineFilled = REFINE.filter((f) => inputs[f.key].trim()).length;

  function openAndFocus(fieldId: string) {
    setRefineOpen(true);
    setTimeout(() => document.getElementById(fieldId)?.focus(), 60);
  }

  const field = (f: RefineField) => (
    <NumberField
      key={f.key}
      id={`f-${f.key}`}
      label={f.label}
      hint={f.hint}
      unit={f.unit}
      currency={currency}
      value={inputs[f.key]}
      onChange={(v) => set(f.key, v)}
      error={parsed.errors[f.key]}
    />
  );

  const orders = metrics?.orders;
  const cards: { key: FieldKey; label: string; Icon: LucideIcon; unit: Unit; hint?: string }[] = [
    { key: "sales", label: "Gross revenue", Icon: TrendingUp, unit: "money", hint: "Before discounts" },
    { key: "adSpend", label: "Ad spend", Icon: Wallet, unit: "money", hint: "Meta, Google, all of it" },
    {
      key: "aov",
      label: "Average order value",
      Icon: ShoppingBag,
      unit: "money",
      hint: orders ? `About ${formatInt(orders)} orders` : "Gross revenue ÷ orders",
    },
    { key: "codShare", label: "COD share", Icon: Truck, unit: "pct", hint: "Share of orders paid on delivery" },
  ];

  return (
    <MotionConfig reducedMotion="user">
      <noscript>
        <style>{"[data-reveal]{opacity:1!important;transform:none!important}"}</style>
      </noscript>
      <div className="min-h-screen lg:grid lg:grid-cols-[16.5rem_minmax(0,1fr)]">
        <aside className="border-border bg-card border-b lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:overflow-y-auto lg:border-r lg:border-b-0">
          <div className="flex items-center justify-between gap-3 p-4 lg:p-5">
            <div>
              <p className="font-semibold">Ecom Pulse</p>
              <p className="text-muted-foreground text-sm">Directional RCA check</p>
            </div>
            <ThemeToggle />
          </div>

          <fieldset className="px-4 pb-4 lg:px-5">
            <legend className="text-muted-foreground mb-2 text-xs font-semibold">What are you looking at?</legend>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
              {PRESETS.map(({ id, label, Icon }) => (
                <label
                  key={id}
                  className="border-border has-[:checked]:border-primary has-[:checked]:bg-accent hover:bg-muted has-[:focus-visible]:ring-ring flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-sm has-[:focus-visible]:ring-2"
                  title={FOCUS_OPTIONS.find((o) => o.id === id)?.hint}
                >
                  <input type="radio" name="focus" value={id} checked={focus === id} onChange={() => setFocus(id)} className="sr-only" />
                  <Icon className="size-4 shrink-0" aria-hidden />
                  <span className="font-medium">{label}</span>
                </label>
              ))}
            </div>
            <p className="text-muted-foreground mt-3 hidden text-xs leading-relaxed lg:block">
              {FOCUS_OPTIONS.find((o) => o.id === focus)?.hint}.
            </p>
          </fieldset>

          <div className="mt-auto hidden p-5 lg:block">
            <Link
              href="/"
              className="text-muted-foreground hover:text-foreground flex min-h-11 items-center gap-2 rounded text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <LayoutDashboard className="size-4" aria-hidden /> Demo dashboard
            </Link>
          </div>
        </aside>

        <main className="min-w-0 px-4 py-6 sm:px-8 lg:py-8">
          <div className="mx-auto max-w-6xl">
            <Reveal className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="text-2xl font-semibold">Unit economics check</h1>
                <p className="text-muted-foreground mt-1 max-w-xl text-sm leading-relaxed">
                  A directional read from headline numbers. It runs in your browser and nothing is saved.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div role="group" aria-label="Currency" className="bg-muted flex rounded-xl p-0.5">
                  {(["INR", "USD"] as Currency[]).map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={currency === c}
                      onClick={() => setCurrency(c)}
                      className={`h-11 min-w-16 rounded-[10px] px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${
                        currency === c ? "bg-card shadow-sm" : "text-muted-foreground"
                      }`}
                    >
                      {SYMBOL[c]} {c}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setInputs(EXAMPLE_INPUTS)}
                  className="text-primary hover:bg-muted min-h-11 rounded-xl px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  Example numbers
                </button>
                {hasAny && (
                  <button
                    type="button"
                    onClick={() => setInputs(EMPTY_INPUTS)}
                    className="text-muted-foreground hover:bg-muted min-h-11 rounded-xl px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    Clear
                  </button>
                )}
              </div>
            </Reveal>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">Headline numbers</h2>
              <CsvPill onLoad={(vals) => setInputs((p) => ({ ...p, ...vals }))} />
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-4">
              {cards.map((c, i) => (
                <Reveal key={c.key} delay={0.04 * (i + 1)} className="border-border bg-card rounded-2xl border p-4">
                  <p className="text-muted-foreground flex items-center gap-1.5 text-sm font-medium">
                    <c.Icon className="size-4 shrink-0" aria-hidden /> {c.label}
                  </p>
                  <div className="mt-2">
                    <NumberField
                      id={`f-${c.key}`}
                      label={c.label}
                      hideLabel
                      unit={c.unit}
                      currency={currency}
                      value={inputs[c.key]}
                      onChange={(v) => set(c.key, v)}
                      error={parsed.errors[c.key]}
                      hint={c.hint}
                      large
                    />
                  </div>
                </Reveal>
              ))}
            </div>

            <details
              open={refineOpen}
              onToggle={(e) => setRefineOpen((e.currentTarget as HTMLDetailsElement).open)}
              className="group border-border bg-card mt-3 rounded-2xl border px-4"
            >
              <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                <span>Add returns, costs and last period</span>
                <span className="text-muted-foreground ml-auto font-mono text-xs font-normal tabular-nums">
                  {refineFilled} of {REFINE.length} added · all optional
                </span>
                <ChevronDown className="text-muted-foreground size-4 shrink-0 transition-transform motion-reduce:transition-none group-open:rotate-180" aria-hidden />
              </summary>
              <div className="grid gap-x-4 gap-y-2 pt-1 pb-4 sm:grid-cols-2 xl:grid-cols-4">{REFINE.map(field)}</div>
            </details>

            <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
              <Reveal delay={0.2}>
                <BridgeCard m={metrics} focus={focus} currency={currency} onAdd={openAndFocus} />
              </Reveal>
              <Reveal delay={0.26}>
                <ReadinessCard m={metrics} focus={focus} currency={currency} inputs={inputs} />
              </Reveal>
            </div>
          </div>
        </main>
      </div>
    </MotionConfig>
  );
}
