"use client";
import React from "react";
import { AlertTriangle } from "lucide-react";

// A courier's weight limits, shown as a highlighted note under the weight when the parcel is outside them. It only informs: it never
// blocks a booking and is never an error. The limits are passed in (grams), so each courier keeps its own.
export const COURIER_WEIGHT_LIMITS = {
  delhiveryB2C: { maxG: 15000, text: "Delhivery B2C: the maximum weight is 15 kg." },
  delhiveryB2B: { minG: 20000, text: "Delhivery B2B: the minimum weight is 20 kg." },
  indiaPost: { maxG: 35000, text: "India Post: the maximum weight is 35 kg." },
};

export default function WeightLimitNote({ grams, limit }) {
  const g = Number(grams);
  if (!limit || !(g > 0)) return null;
  const over = limit.maxG && g > limit.maxG;
  const under = limit.minG && g < limit.minG;
  if (!over && !under) return null;
  return (
    <p className="mt-2 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
      <AlertTriangle size={14} className="mt-0.5 shrink-0" />
      <span>
        {limit.text} This parcel is {g >= 1000 ? `${Math.round(g / 10) / 100} kg` : `${g} g`}
        {over ? ", which is over the limit." : ", which is below it."} Check with the courier before booking.
      </span>
    </p>
  );
}
