import { recordShipmentAccount, useShipmentAccount } from "@/lib/courierShipmentAccounts";
import { NextResponse } from "next/server";
import { authenticateRequest, requireShippingAccess } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { delhiveryB2BRaw } from "@/lib/delhiveryB2B";

const SIZES = ["sm", "md", "a4", "std"];

// Every string in Delhivery's answer that is a label image: a data URL, an http link, or a bare base64 PNG.
function collectImages(node, out = [], depth = 0) {
  if (node == null || depth > 6) return out;
  if (typeof node === "string") {
    if (/^data:image\//i.test(node) || /^https?:\/\//i.test(node)) out.push(node);
    else if (node.length > 400 && /^[A-Za-z0-9+/=\s]+$/.test(node)) out.push(`data:image/png;base64,${node.replace(/\s/g, "")}`);
    return out;
  }
  if (Array.isArray(node)) { for (const n of node) collectImages(n, out, depth + 1); return out; }
  if (typeof node === "object") for (const v of Object.values(node)) collectImages(v, out, depth + 1);
  return out;
}

const parse = (buffer) => { try { return JSON.parse(buffer.toString("utf8")); } catch { return null; } };

// GET ?lrn=...&size=sm|md|a4|std   -> printable page with the shipping label of every box
// GET ?lrn=...&type=lr             -> the LR copy
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireShippingAccess(user);
  const params = new URL(request.url).searchParams;
  const lrn = String(params.get("lrn") || "").trim();
  if (!/^[A-Za-z0-9-]{4,40}$/.test(lrn)) return NextResponse.json({ message: "A valid LR number is required." }, { status: 400 });
  await useShipmentAccount(lrn);

  try {
    if (params.get("type") === "lr") {
      const r = await delhiveryB2BRaw(`/lr_copy/print/${encodeURIComponent(lrn)}`);
      if (!r.ok) return NextResponse.json({ message: parse(r.buffer)?.message || `Delhivery returned HTTP ${r.status} for the LR copy.`, response: parse(r.buffer) }, { status: r.status });
      if (r.buffer.subarray(0, 4).toString() === "%PDF") {
        return new NextResponse(r.buffer, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="LR-${lrn}.pdf"` } });
      }
      const json = parse(r.buffer);
      const link = json && JSON.stringify(json).match(/https?:\/\/[^"\\]+/);
      if (link) {
        const f = await fetch(link[0]);
        const buf = Buffer.from(await f.arrayBuffer());
        if (buf.subarray(0, 4).toString() === "%PDF") return new NextResponse(buf, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="LR-${lrn}.pdf"` } });
      }
      return NextResponse.json({ message: "Delhivery did not return an LR copy PDF.", response: json }, { status: 502 });
    }

    const size = SIZES.includes(params.get("size")) ? params.get("size") : "std";
    const r = await delhiveryB2BRaw(`/label/get_urls/${size}/${encodeURIComponent(lrn)}`);
    const json = parse(r.buffer);
    if (!r.ok) return NextResponse.json({ message: json?.message || json?.error || `Delhivery returned HTTP ${r.status} for the label.`, response: json }, { status: r.status });
    const images = [...new Set(collectImages(json))];
    if (!images.length) return NextResponse.json({ message: "Delhivery did not return any label for this LR number.", response: json }, { status: 502 });

    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Labels ${lrn}</title>
<style>body{margin:0;background:#f1f5f9}img{display:block;margin:8px auto;max-width:100%;background:#fff;page-break-after:always}@media print{body{background:#fff}img{margin:0}}</style></head>
<body>${images.map((s) => `<img src="${s.replace(/"/g, "&quot;")}">`).join("")}<script>window.addEventListener("load",function(){setTimeout(function(){window.print()},500)})</script></body></html>`;
    return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  } catch (err) {
    return NextResponse.json({ message: err.message, response: err.payload || null }, { status: err.status || 500 });
  }
});
