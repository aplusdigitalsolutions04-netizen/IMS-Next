"use client";
import React, { useRef, useState } from "react";
import { ArrowRight, CheckCircle, ChevronDown } from "lucide-react";

// While a section's "Next" button checks its own fields, the form must not treat the resulting "invalid" events as a failed save
// (which opens every section). A form's onInvalidCapture asks isNextChecking() first.
let nextChecking = false;
export const isNextChecking = () => nextChecking;

// Same dropdown card as New Dispatch: click the header to open or close; when closed it shows a green summary of what is filled
// (or a red "Required" tag). The content stays in the page when closed, so form values and required-field checks keep working.
export default function AccordionSection({ icon: Icon, title, summary, open, onToggle, required = false, nextTitle, onNext, children }) {
  const filled = !open && !!summary;
  const [settled, setSettled] = useState(open);
  const bodyRef = useRef(null);
  const [nextMsg, setNextMsg] = useState("");
  // "Next": stay here while a field of this section is invalid or a required section is still empty (and say what), otherwise open the next one.
  const goNextClick = () => {
    const bad = bodyRef.current?.querySelector(":invalid");
    if (bad) { setNextMsg(""); bad.focus?.(); nextChecking = true; try { bad.reportValidity?.(); } finally { nextChecking = false; } return; }
    if (required && !summary) { setNextMsg("Fill in the required details of this section first."); return; }
    setNextMsg("");
    onNext?.();
  };
  return (
    <div className={`rounded-2xl border bg-white transition-shadow duration-200 ${open ? "border-indigo-200 shadow-md" : "border-slate-200 shadow-sm hover:shadow-md"}`}>
      <button type="button" onClick={() => { setSettled(false); onToggle(); }} aria-expanded={open}
        className="flex w-full items-center gap-3 rounded-2xl px-4 py-3.5 text-left">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors duration-200 ${open ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-600"}`}>
          {Icon && <Icon size={18} />}
        </span>
        <span className="text-[15px] font-bold text-slate-800">{title}</span>
        {filled ? (
          <span className="ml-1 flex min-w-0 items-center gap-1.5 rounded-full border border-emerald-100 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
            <CheckCircle size={12} className="shrink-0" /><span className="truncate">{summary}</span>
          </span>
        ) : !open && required ? (
          <span className="ml-1 rounded-full border border-red-100 bg-red-50 px-2.5 py-0.5 text-[11px] font-bold text-red-600">Required</span>
        ) : null}
        <ChevronDown size={18} className={`ml-auto shrink-0 transition-transform duration-300 ${open ? "rotate-180 text-indigo-600" : "text-slate-400"}`} />
      </button>
      <div className={`grid transition-[grid-template-rows] duration-300 ease-out ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
        onTransitionEnd={(e) => { if (e.target === e.currentTarget) setSettled(open); }}>
        <div className={`min-h-0 ${open && settled ? "overflow-visible" : "overflow-hidden"}`} aria-hidden={!open}>
          <div ref={bodyRef} className={`space-y-4 border-t border-slate-100 px-4 pb-5 pt-4 transition-opacity duration-300 ${open ? "opacity-100" : "opacity-0"}`}>
            {children}
            {onNext && nextTitle && (
              <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                {nextMsg && <span className="mr-auto text-xs font-semibold text-red-600">{nextMsg}</span>}
                <button type="button" onClick={goNextClick}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700 active:scale-[.98]">
                  Next: {nextTitle} <ArrowRight size={15} />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
