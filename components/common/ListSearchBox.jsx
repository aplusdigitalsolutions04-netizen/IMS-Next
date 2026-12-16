"use client";
import React from "react";
import { Search } from "lucide-react";

// Small search box shown above the simple Settings master lists (Platform, Care Pack, Delivery Partner);
// those lists are loaded in full, so the caller filters them in the browser.
export default function ListSearchBox({ value, onChange, placeholder = "Search..." }) {
  return (
    <div className="relative mb-4 w-full max-w-md">
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full bg-white border border-slate-200 rounded-xl py-2.5 pl-9 pr-4 text-sm outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-300"
      />
    </div>
  );
}

export const matchesSearch = (search, ...fields) => {
  const q = search.trim().toLowerCase();
  return !q || fields.some((f) => String(f || "").toLowerCase().includes(q));
};
