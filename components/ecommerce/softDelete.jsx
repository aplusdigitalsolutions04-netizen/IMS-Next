"use client";
import React from "react";
import { Trash2, Undo2, Loader2 } from "lucide-react";
import Swal from "sweetalert2";
import { getStoredUser } from "@/lib/client/auth";
import { ecomOrderService } from "@/lib/services/ecomOrderService";

// Shared pieces of the soft delete used by every E-commerce screen. A deleted row is only hidden; each screen
// has a "Deleted" view where it can be restored.

export const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;

/** Admin, or a user who was given the delete permission of this screen (e.g. "ecomShipments"). */
export function canDeleteEcom(key) {
  const u = getStoredUser();
  return u?.role?.toLowerCase() === "admin" || [].concat(key).some((k) => !!u?.[`allow_delete_${k}`]);
}

/** Orders can be deleted from several screens; the delete permission of any of them is enough. */
export const canDeleteOrders = () => canDeleteEcom(["ecomShipments", "ecomStockOut", "ecomPickList", "ecomScan"]);

export async function confirmSoftDelete({ title, text, confirm = "Delete" }) {
  const r = await Swal.fire({
    title, text, icon: "warning", showCancelButton: true, confirmButtonText: confirm, confirmButtonColor: "#dc2626",
  });
  return r.isConfirmed;
}

/** Runs fn and reports the result; returns true when it worked. */
export async function runAction(fn, { ok, failTitle = "Could not complete" }) {
  try {
    const out = await fn();
    if (ok) Swal.fire({ toast: true, position: "top-end", icon: "success", title: typeof ok === "function" ? ok(out) : ok, showConfirmButton: false, timer: 2200 });
    return true;
  } catch (err) {
    Swal.fire(failTitle, errMsg(err, "Something went wrong"), "error");
    return false;
  }
}

export function DeleteButton({ onClick, title = "Delete", busy = false, size = 15, className = "" }) {
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); onClick(e); }} disabled={busy} title={title}
      className={`p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 rounded-lg disabled:opacity-40 ${className}`}>
      {busy ? <Loader2 size={size} className="animate-spin" /> : <Trash2 size={size} />}
    </button>
  );
}

export function RestoreButton({ onClick, busy = false, label = "Restore" }) {
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); onClick(e); }} disabled={busy}
      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 disabled:opacity-40">
      {busy ? <Loader2 size={13} className="animate-spin" /> : <Undo2 size={13} />} {label}
    </button>
  );
}

/** The "Deleted (n)" switch placed next to a screen's filters. Only shown to people who can delete. */
export function DeletedToggle({ active, count = 0, onChange, className = "" }) {
  return (
    <button type="button" onClick={() => onChange(!active)}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${active ? "bg-red-600 text-white border-red-600" : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"} ${className}`}>
      <Trash2 size={13} /> Deleted{count > 0 ? ` (${count})` : ""}
    </button>
  );
}

/** "Deleted by X on <date>" for a deleted row. */
export function deletedNote(row) {
  if (!row?.deletedAt) return "";
  const d = new Date(row.deletedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  return `Deleted${row.deletedBy ? ` by ${row.deletedBy}` : ""} · ${d}`;
}

/**
 * Delete (soft) an e-commerce order after a confirmation that says what will happen. `order` needs
 * { guid, orderId, isStocked | stockOutId }. Resolves true when it was deleted.
 */
export async function deleteEcomOrder(order) {
  const stocked = !!(order.isStocked || order.stockOutId);
  const ok = await confirmSoftDelete({
    title: `Delete order ${order.orderId || "(no Order ID)"}?`,
    text: stocked
      ? "This order is stocked out. Its stock will be put back, and the order is hidden. You can restore it later from Deleted, but it will need a new Stock Out."
      : "The order is hidden from every E-commerce screen. You can restore it later from Deleted.",
  });
  if (!ok) return false;
  return runAction(() => ecomOrderService.deleteOrder(order.guid), { ok: (r) => r?.message || "Order deleted", failTitle: "Could not delete the order" });
}

export async function restoreEcomOrder(order) {
  return runAction(() => ecomOrderService.restoreOrder(order.guid), { ok: "Order restored", failTitle: "Could not restore the order" });
}
