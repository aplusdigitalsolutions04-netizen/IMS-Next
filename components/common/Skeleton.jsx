"use client";
import React from "react";

// Grey placeholder bars shown while a list is loading, instead of a spinner on an empty screen.
// <SkeletonRows rows={6} cols={5} /> fills a table body (use inside <tbody>), <SkeletonCards count={8} /> fills a card grid.
const bar = "ims-skel rounded-md bg-slate-200/80";
const widths = ["w-24", "w-32", "w-20", "w-28", "w-16", "w-36"];

export function SkeletonRows({ rows = 6, cols = 5 }) {
  return Array.from({ length: rows }).map((_, r) => (
    <tr key={r} aria-hidden="true">
      {Array.from({ length: cols }).map((__, c) => (
        <td key={c} className="p-3"><div className={`${bar} h-3.5 ${widths[(r + c) % widths.length]}`} /></td>
      ))}
    </tr>
  ));
}

export function SkeletonCards({ count = 8 }) {
  return Array.from({ length: count }).map((_, i) => (
    <div key={i} aria-hidden="true" className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className={`${bar} h-4 w-2/3`} />
      <div className={`${bar} mt-3 h-3 w-full`} />
      <div className={`${bar} mt-2 h-3 w-5/6`} />
      <div className={`${bar} mt-4 h-8 w-24 rounded-xl`} />
    </div>
  ));
}
