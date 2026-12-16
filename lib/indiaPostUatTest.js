import { randomUUID } from "node:crypto";
import { testIndiaPostLogin, searchOffices, getTariff, loadIndiaPostSettings, trackArticles } from "@/lib/indiaPost";
import { getBookingConfig, bookingMissingConfig, createShipment, fetchLabelPdf, getShipment } from "@/lib/indiaPostBooking";

// Calls every India Post API once with sample data, so their answers land in the API log and can be sent to India Post for UAT
// verification. It only runs against the UAT (test) server: a real booking on production costs money.
export const isUatUrl = (base) => /(^|\/\/)(test\.cept\.gov\.in|localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(base || "");
const rnd = (n) => String(Math.floor(Math.random() * 10 ** n)).padStart(n, "0");
const why = (err) => (err?.cause ? `${err.message}: ${err.cause.code || ""} ${err.cause.message || ""}`.trim() : String(err?.message || err));

export async function runUatTests({ actor, companyGuid }) {
  const steps = [];
  const run = async (step, fn) => { try { steps.push({ step, ok: true, detail: await fn() }); } catch (err) { steps.push({ step, ok: false, detail: why(err) }); } };
  const v = await loadIndiaPostSettings();
  const base = v.baseUrl || "https://test.cept.gov.in/beextcustomer/v1";
  if (!isUatUrl(base)) {
    return [{ step: "Safety check", ok: false, detail: `The API base URL is ${base}. The UAT test only runs on the UAT server (https://test.cept.gov.in/...), because it books real shipments.` }];
  }

  await run("1. Login (token)", async () => { await testIndiaPostLogin(); return "Token received"; });

  const cfg = await getBookingConfig("SP");
  const senderPin = cfg.sender.pincode || "600001";
  let officeId = cfg.dropoffOfficeId;
  await run("2. Pincode search", async () => {
    const offices = await searchOffices(senderPin);
    if (!officeId && offices[0]) officeId = String(offices[0].office_id);
    return `${offices.length} delivery offices for ${senderPin}`;
  });
  await run("3. Tariff - Speed Post", async () => {
    const t = await getTariff({ product: "SP", weight: 750, sourcePincode: senderPin, destinationPincode: "110001", length: 20, width: 15, height: 5 });
    return `Total Rs ${t?.final_amount ?? t?.total_with_tax ?? "?"}`;
  });
  await run("4. Tariff - Business Parcel", async () => {
    const t = await getTariff({ product: "BP", weight: 1000, sourcePincode: senderPin, destinationPincode: "110001", length: 20, width: 15, height: 5 });
    return `Total Rs ${t?.final_amount ?? t?.total_with_tax ?? "?"}`;
  });

  const booked = [];
  for (const service of ["SP", "BP"]) {
    const name = service === "SP" ? "Speed Post" : "Business Parcel";
    const missing = await bookingMissingConfig(service);
    if (missing.length) { steps.push({ step: `5. Bulk booking - ${name}`, ok: false, detail: `Skipped, not set up in Courier Settings: ${missing.join(", ")}` }); continue; }
    await run(`5. Bulk booking - ${name}`, async () => {
      // different details on every run, so India Post does not treat it as an article that was already booked
      const key = randomUUID();
      const r = await createShipment({ orderGuid: key, companyGuid, actor, standalone: true, input: {
        product: service, weight: service === "SP" ? 740 + Number(rnd(2)) : 1000 + Number(rnd(2)), length: 20, breadth: 15, height: 5,
        receiverName: `UAT Tester ${rnd(4)}`, receiverMobile: `98${rnd(8)}`, receiverAddress: `House ${rnd(4)}, Sector ${rnd(2)}, Test Colony`,
        receiverPincode: "110001", receiverCity: "NEW DELHI", receiverState: "DELHI", officeId, reference: `UAT-${service}-${Date.now().toString().slice(-8)}`,
      } });
      booked.push({ barcode: r.barcode, key });
      return `Booked ${r.barcode} (Rs ${r.tariff ?? "?"})`;
    });
  }

  for (const b of booked) {
    await run(`6. Address label - ${b.barcode}`, async () => {
      const s = await getShipment(b.key, companyGuid);
      const pdf = await fetchLabelPdf(s);
      return `PDF received (${pdf.length} bytes)`;
    });
  }
  if (booked.length) {
    await run("7. Tracking", async () => {
      const map = await trackArticles(booked.map((b) => b.barcode), { log: true });
      return `${map.size} of ${booked.length} have events (not tracked yet is normal until the parcel is received at the booking office)`;
    });
  }
  return steps;
}
