"use client";

import { useState } from "react";

import type { Currency } from "@/lib/format";
import { FOCUS_OPTIONS, snapshotText, type Focus, type Inputs } from "@/lib/direction-check";

const base =
  "inline-flex h-11 items-center justify-center rounded-xl px-5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card focus-visible:outline-none";

export function NextStep({ inputs, currency, focus }: { inputs: Inputs; currency: Currency; focus: Focus }) {
  const email = process.env.NEXT_PUBLIC_CONTACT_EMAIL;
  const [copied, setCopied] = useState(false);
  const snapshot = snapshotText(inputs, currency, FOCUS_OPTIONS.find((o) => o.id === focus)?.label ?? "");

  const mail = (subject: string, intro: string) =>
    email ? `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(`${intro}\n\n${snapshot}`)}` : undefined;

  async function copy() {
    try {
      await navigator.clipboard.writeText(snapshot);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div>
      <h3 className="font-semibold">If you want this checked against your real data</h3>
      <p className="text-muted-foreground mt-1.5 text-sm leading-relaxed">
        A fixed-scope D2C Growth &amp; Unit-Economics Audit, with scope agreed before any work starts. Or start smaller:
        send a snapshot and get a short written read on what to check first.
      </p>
      <div className="mt-4 flex flex-wrap gap-2.5">
        {email ? (
          <>
            <a
              href={mail("D2C Growth & Unit-Economics Audit", "I’d like to know more about a fixed-scope audit.")}
              className={`${base} bg-primary text-primary-foreground hover:bg-primary/90`}
            >
              Request a fixed-scope audit
            </a>
            <a href={mail("Snapshot for a teardown", "Here’s a quick snapshot of our numbers.")} className={`${base} border-border hover:bg-muted border`}>
              Send a snapshot
            </a>
          </>
        ) : (
          <button type="button" onClick={copy} className={`${base} bg-primary text-primary-foreground hover:bg-primary/90`}>
            {copied ? "Snapshot copied" : "Copy my snapshot"}
          </button>
        )}
      </div>
      <p className="text-muted-foreground mt-2.5 text-xs">
        Nothing is sent until you press send in your own email.{!email && " Paste the copied snapshot into a message to us."}
      </p>
    </div>
  );
}
