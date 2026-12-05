"use client";

import { useRef, useState } from "react";

import { CSV_COLUMNS_HELP, parseCsv, SAMPLE_CSV, type FieldKey } from "@/lib/direction-check";

type Props = { onLoad: (values: Partial<Record<FieldKey, string>>) => void };

export function CsvDrop({ onLoad }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  async function handle(file: File | undefined) {
    if (!file) return;
    if (file.size > 2_000_000) {
      setStatus({ ok: false, text: "That file is over 2 MB. Export a weekly or monthly summary instead of every order." });
      return;
    }
    const result = parseCsv(await file.text());
    if (!result.ok) {
      setStatus({ ok: false, text: result.message });
      return;
    }
    onLoad(result.values);
    setStatus({
      ok: true,
      text: `Read ${result.rows} ${result.rows === 1 ? "row" : "rows"} and filled in ${result.found.join(", ")}. Check the numbers below and add the rest by hand.`,
    });
  }

  const sampleHref = `data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE_CSV)}`;

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void handle(e.dataTransfer.files[0]);
        }}
        className={`rounded-2xl border border-dashed px-4 py-4 text-sm transition-colors ${
          over ? "border-primary bg-accent" : "border-border bg-card"
        }`}
      >
        <p className="text-foreground">
          Have a summary export? Drop a CSV here, or{" "}
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="text-primary inline-block min-h-11 rounded py-2.5 underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            choose a file
          </button>
          .
        </p>
        <p className="text-muted-foreground mt-1">
          We look for columns named {CSV_COLUMNS_HELP}. Rows are added up. The file is read in your browser and is never uploaded.
          {" "}
          <a
            href={sampleHref}
            download="sample-orders-summary.csv"
            className="text-primary inline-block min-h-11 rounded py-2.5 underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Download a sample
          </a>
        </p>
        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          aria-label="Upload a CSV file"
          onChange={(e) => {
            void handle(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      {status && (
        <p role="status" className={`mt-2 text-sm ${status.ok ? "text-positive" : "text-risk"}`}>
          {status.text}
        </p>
      )}
    </div>
  );
}
