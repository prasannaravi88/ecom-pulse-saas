"use client";

import type { Currency } from "@/lib/format";

export const SYMBOL: Record<Currency, string> = { INR: "₹", USD: "$" };

export type Unit = "money" | "pct" | "x" | "none";

type Props = {
  id: string;
  label?: string;
  hint?: string;
  optional?: boolean;
  unit?: Unit;
  currency: Currency;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  large?: boolean;
  hideLabel?: boolean;
};

/** One numeric input with a unit, an inline hint and an inline error. */
export function NumberField({ id, label, hint, optional, unit = "none", currency, value, onChange, error, large, hideLabel }: Props) {
  return (
    <div>
      {label && (
        <label htmlFor={id} className={hideLabel ? "sr-only" : "text-sm font-medium"}>
          {label}
          {optional && <span className="text-muted-foreground ml-1.5 text-xs font-normal">optional</span>}
        </label>
      )}
      <div
        className={`bg-background flex items-center rounded-xl border px-3 focus-within:ring-2 focus-within:ring-ring ${
          label && !hideLabel ? "mt-1.5" : ""
        } ${large ? "h-12" : "h-11"} ${error ? "border-risk" : "border-border focus-within:border-ring"}`}
      >
        {unit === "money" && <span className="text-muted-foreground mr-1.5 font-mono text-sm">{SYMBOL[currency]}</span>}
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={!!error}
          aria-describedby={`${id}-d`}
          className={`w-full min-w-0 bg-transparent font-mono tabular-nums outline-none ${large ? "text-xl font-medium" : "text-base"}`}
        />
        {unit === "pct" && <span className="text-muted-foreground ml-1.5 font-mono text-sm">%</span>}
        {unit === "x" && <span className="text-muted-foreground ml-1.5 font-mono text-sm">x</span>}
      </div>
      <p id={`${id}-d`} className={`mt-1 min-h-4 text-xs ${error ? "text-risk" : "text-muted-foreground"}`}>
        {error ?? hint ?? ""}
      </p>
    </div>
  );
}
