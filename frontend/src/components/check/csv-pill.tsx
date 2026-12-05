"use client";

import { ClipboardPaste, FileUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CSV_COLUMNS_HELP, parseCsv, SAMPLE_CSV, type FieldKey } from "@/lib/direction-check";

type Props = { onLoad: (values: Partial<Record<FieldKey, string>>) => void };

const btn =
  "text-foreground hover:bg-muted inline-flex h-11 items-center gap-1.5 rounded-full px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

export function CsvPill({ onLoad }: Props) {
  const file = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState("");
  const pasteBtn = useRef<HTMLButtonElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!pasting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setPasting(false);
      pasteBtn.current?.focus();
    };
    area.current?.focus();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pasting]);

  function ingest(content: string) {
    const r = parseCsv(content);
    if (!r.ok) return setStatus({ ok: false, text: r.message });
    onLoad(r.values);
    setPasting(false);
    setText("");
    setStatus({
      ok: true,
      text: `Read ${r.rows} ${r.rows === 1 ? "row" : "rows"}. Filled in ${r.found.join(", ")}. Check them, then add the rest.`,
    });
  }

  async function handleFile(f: File | undefined) {
    if (!f) return;
    if (f.size > 2_000_000) return setStatus({ ok: false, text: "That file is over 2 MB. Export a weekly or monthly summary instead." });
    ingest(await f.text());
  }

  const sample = `data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE_CSV)}`;

  return (
    <div className="relative w-full sm:w-auto">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void handleFile(e.dataTransfer.files[0]);
        }}
        className={`flex min-h-11 flex-wrap items-center gap-x-1 rounded-full border border-dashed px-2 py-1 ${
          over ? "border-primary bg-accent" : "border-border bg-card"
        }`}
      >
        <span className="text-muted-foreground pr-1 pl-2 text-sm">CSV</span>
        <button type="button" className={btn} onClick={() => file.current?.click()}>
          <FileUp className="size-4" aria-hidden /> Upload or drop
        </button>
        <button ref={pasteBtn} type="button" className={btn} aria-expanded={pasting} onClick={() => setPasting((p) => !p)}>
          <ClipboardPaste className="size-4" aria-hidden /> Paste
        </button>
        <a href={sample} download="sample-orders-summary.csv" className={`${btn} text-primary`}>
          Sample
        </a>
        <input
          ref={file}
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          aria-label="Upload a CSV file"
          onChange={(e) => {
            void handleFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>

      {pasting && (
        <div className="border-border bg-card z-20 mt-2 w-full sm:absolute sm:right-0 sm:w-[28rem] sm:max-w-[calc(100vw-4rem)] rounded-2xl border p-4 shadow-sm">
          <label htmlFor="csv-paste" className="text-sm font-medium">
            Paste your summary
          </label>
          <p className="text-muted-foreground mt-0.5 text-xs">
            Header row first. Columns we look for: {CSV_COLUMNS_HELP}. Rows are added up.
          </p>
          <textarea
            ref={area}
            id="csv-paste"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={6}
            className="border-border bg-background mt-2 w-full rounded-xl border p-3 font-mono text-base focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          />
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={!text.trim()}
              onClick={() => ingest(text)}
              className="bg-primary text-primary-foreground h-11 rounded-xl px-4 text-sm font-medium disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none"
            >
              Read it
            </button>
            <button type="button" onClick={() => setPasting(false)} className="hover:bg-muted h-11 rounded-xl px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              Cancel
            </button>
          </div>
        </div>
      )}
      {status && (
        <p role="status" className={`mt-2 text-xs ${status.ok ? "text-positive" : "text-risk"}`}>
          {status.text}
        </p>
      )}
    </div>
  );
}
