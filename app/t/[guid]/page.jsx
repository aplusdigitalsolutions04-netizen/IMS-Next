import { redirect } from "next/navigation";
import { mysqlPool } from "@/lib/db";
import { courierTrackLink } from "@/lib/whatsapp/trackLink";
import TrackCopy from "./TrackCopy";

// The page a customer reaches from the tracking link in the WhatsApp dispatch message. It is public (no login) and shows only the
// courier and tracking id of that one order. A courier link that already carries the tracking id is opened straight away; for any
// other courier the id is copied here and the courier's tracking site is opened, so the customer only has to paste it.
export const dynamic = "force-dynamic";
export const metadata = { title: "Track your shipment" };

export default async function TrackPage({ params }) {
  const { guid } = await params;
  let row = null;
  if (/^[0-9a-fA-F-]{36}$/.test(guid)) {
    const [[r]] = await mysqlPool.query(
      `SELECT o.companyGuid, ol.courierPartner, ol.trackingId FROM orders o JOIN order_logistics ol ON ol.orderGuid = o.guid WHERE o.guid = ? AND COALESCE(o.isDeleted, 0) = 0`, [guid]
    );
    row = r || null;
  }
  const link = row?.trackingId ? await courierTrackLink(row.companyGuid, row.courierPartner, row.trackingId) : null;
  if (link?.prefilled) redirect(link.url);
  return <TrackCopy courier={row?.courierPartner || ""} trackingId={row?.trackingId || ""} url={link?.url || ""} />;
}
