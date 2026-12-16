"use client";
import React from "react";

// A plain-text reply carries the older mail underneath, every line starting with ">", usually after an
// "On <date>, <name> wrote:" line. Split it off so only the new message shows and the old part sits
// behind a button (like Gmail's "..." fold).
export function splitQuoted(text) {
  const lines = String(text || "").split(/\r?\n/);
  const first = lines.findIndex((l) => /^\s*>/.test(l));
  if (first < 0) return { main: lines.join("\n"), quoted: "" };
  let start = first;
  let k = first - 1;
  while (k >= 0 && !lines[k].trim()) k--; // skip blank lines between the header and the quote
  if (k >= 0 && /wrote:\s*$/i.test(lines[k])) {
    start = k;
    // the "On ... wrote:" header can wrap onto two lines
    if (k > 0 && !/^\s*On\b/i.test(lines[k]) && /^\s*On\b/i.test(lines[k - 1])) start = k - 1;
  }
  const main = lines.slice(0, start).join("\n").replace(/\s+$/, "");
  return { main, quoted: lines.slice(start).join("\n") };
}

export default function QuotedText({ text, className = "" }) {
  const [open, setOpen] = React.useState(false);
  const { main, quoted } = React.useMemo(() => splitQuoted(text), [text]);
  return (
    <div className={className}>
      {main && <div className="whitespace-pre-wrap break-words">{main}</div>}
      {quoted && (
        <div className={main ? "mt-2" : ""}>
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-bold text-slate-500 hover:bg-slate-100"
            title={open ? "Hide the earlier mail" : "Show the earlier mail"}
          >
            {open ? "Hide quoted text" : "••• Show quoted text"}
          </button>
          {open && <div className="mt-2 whitespace-pre-wrap break-words border-l-2 border-slate-200 pl-3 text-slate-500">{quoted}</div>}
        </div>
      )}
    </div>
  );
}
