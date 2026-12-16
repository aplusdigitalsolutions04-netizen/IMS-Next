// Public tracking websites of common couriers, used when the company has not set its own link for a courier
// (Settings > Dispatch Mails > delivery partner links always wins). {ID} is replaced by the tracking id; a URL without {ID}
// is just the courier's tracking page, where the customer pastes the id.
const COURIERS = [
  { match: /delhivery|^\s*delivery\s*$/i, url: "https://www.delhivery.com/track-v2/package/{ID}" },
  { match: /india\s*post|speed\s*post|indiapost/i, url: "https://www.indiapost.gov.in/_layouts/15/dop.portal.tracking/trackconsignment.aspx" },
  { match: /blue\s*dart|bluedart/i, url: "https://www.bluedart.com/trackdartresult?trackFor=0&trackNo={ID}" },
  { match: /dtdc/i, url: "https://www.dtdc.in/tracking.asp" },
  { match: /\btci\b|tci\s*express/i, url: "https://www.tciexpress.in/Tracking.aspx" },
  { match: /ecom\s*express/i, url: "https://ecomexpress.in/tracking/?awb_field={ID}" },
  { match: /xpress\s*bees|xpressbees/i, url: "https://www.xpressbees.com/shipment/tracking" },
  { match: /shiprocket/i, url: "https://www.shiprocket.in/shipment-tracking/" },
  { match: /ekart/i, url: "https://ekartlogistics.com/shipmenttrack/{ID}" },
  { match: /gati/i, url: "https://www.gati.com/track-by-docket/" },
  { match: /professional\s*courier/i, url: "https://www.tpcindia.com/" },
  { match: /porter/i, url: "https://porter.in/" },
  { match: /flipkart/i, url: "https://www.flipkart.com/account/orders" },
  { match: /amazon/i, url: "https://www.amazon.in/gp/css/order-history" },
];

// Returns { url, prefilled } - prefilled means the link already opens this tracking id - or null for an unknown courier.
export function defaultTrackingLink(courier, trackingId) {
  const c = COURIERS.find((x) => x.match.test(String(courier || "")));
  if (!c) return null;
  const hasId = c.url.includes("{ID}");
  if (hasId && !trackingId) return { url: c.url.split("{ID}")[0].replace(/[/?=]+$/, ""), prefilled: false };
  return { url: c.url.replace("{ID}", encodeURIComponent(String(trackingId || "").trim())), prefilled: hasId };
}
