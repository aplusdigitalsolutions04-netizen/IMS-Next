"use client";
import { useEffect, useState } from "react";

// Copies the tracking id and then opens the courier's tracking page, where the customer pastes it.
export default function TrackCopy({ courier, trackingId, url }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try { await navigator.clipboard.writeText(trackingId); setCopied(true); return true; } catch { /* the browser asked for a tap first */ }
    try {
      const ta = document.createElement("textarea");
      ta.value = trackingId; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      if (ok) setCopied(true);
      return ok;
    } catch { return false; }
  };

  // copy as soon as the page opens, then go to the courier's site after a moment (only when the copy worked)
  useEffect(() => {
    if (!trackingId) return undefined;
    let timer;
    copy().then((ok) => { if (ok && url) timer = setTimeout(() => { window.location.href = url; }, 2200); });
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!trackingId) {
    return (
      <main style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "system-ui, sans-serif", padding: 24, background: "#f8fafc" }}>
        <p style={{ color: "#475569", textAlign: "center" }}>Tracking details for this order are not available yet.<br />Please check again later.</p>
      </main>
    );
  }

  return (
    <main style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "system-ui, sans-serif", padding: 20, background: "#f1f5f9" }}>
      <div style={{ width: "100%", maxWidth: 380, background: "#fff", borderRadius: 18, padding: 26, boxShadow: "0 10px 30px rgba(15,23,42,.1)", textAlign: "center" }}>
        <div style={{ fontSize: 34 }}>📦</div>
        <h1 style={{ fontSize: 19, margin: "8px 0 2px", color: "#0f172a" }}>Track your shipment</h1>
        {courier && <p style={{ margin: 0, color: "#64748b", fontSize: 14 }}>{courier}</p>}
        <div style={{ margin: "18px 0 6px", fontSize: 12, color: "#64748b", textTransform: "uppercase", letterSpacing: ".06em" }}>Tracking ID</div>
        <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 20, fontWeight: 700, color: "#0f172a", wordBreak: "break-all", background: "#f1f5f9", borderRadius: 10, padding: "10px 12px" }}>{trackingId}</div>
        <p style={{ margin: "12px 0 16px", fontSize: 13, color: copied ? "#047857" : "#64748b" }}>
          {copied ? "✅ Copied. Paste it on the courier's tracking page." : "Tap the button to copy the tracking ID."}
        </p>
        <button onClick={async () => { await copy(); if (url) window.location.href = url; }} style={{ width: "100%", border: 0, borderRadius: 12, padding: "13px 0", background: "#4f46e5", color: "#fff", fontSize: 15, fontWeight: 700, cursor: "pointer" }}>
          Copy ID &amp; open tracking page
        </button>
        {copied && url && <p style={{ margin: "12px 0 0", fontSize: 12, color: "#94a3b8" }}>Opening the courier&apos;s page...</p>}
      </div>
    </main>
  );
}
