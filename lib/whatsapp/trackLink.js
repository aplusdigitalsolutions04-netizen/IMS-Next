import { mysqlPool } from "@/lib/db";
import { buildTrackingLink, trackingLinkTemplateFor } from "@/lib/orderMailTasks";
import { defaultTrackingLink } from "./couriers";

// Where a customer goes to follow a parcel: { url, prefilled }. `prefilled` means the courier's own link already carries the
// tracking id (so it opens straight on the parcel); otherwise it is the courier's tracking page, where the id must be pasted.
// A link set for the courier in the company's Dispatch Mail settings wins over the built-in list.
export async function courierTrackLink(companyGuid, courier, trackingId) {
  if (!trackingId) return null;
  const template = await trackingLinkTemplateFor(companyGuid, courier).catch(() => null);
  const fromTemplate = template ? buildTrackingLink(template, trackingId) : null;
  if (fromTemplate) return { url: fromTemplate, prefilled: true };
  return defaultTrackingLink(courier, trackingId);
}

/** The IMS address customers' links start with ("https://ims.example.com"): env WHATSAPP_PUBLIC_URL, or the address the app was last opened on. */
export async function publicBaseUrl() {
  const env = process.env.WHATSAPP_PUBLIC_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (env) return env.replace(/\/+$/, "");
  const [[row]] = await mysqlPool.query("SELECT v FROM whatsapp_settings WHERE k = 'publicBaseUrl'").catch(() => [[null]]);
  return row?.v ? row.v.replace(/\/+$/, "") : "";
}

/** The link put in the WhatsApp message. A prefilled courier link is sent as it is; any other courier gets the IMS page
 *  (/t/<order>) that copies the tracking id and then opens the courier's site. */
export async function customerTrackLink({ orderGuid, companyGuid, courier, trackingId }) {
  const link = await courierTrackLink(companyGuid, courier, trackingId);
  if (link?.prefilled) return { url: link.url, auto: true };
  const base = await publicBaseUrl();
  if (base && link) return { url: `${base}/t/${orderGuid}`, auto: true };
  return link ? { url: link.url, auto: false } : null;
}
