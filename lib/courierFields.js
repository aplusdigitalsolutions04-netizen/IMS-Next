// Fields of the Courier Settings page, shared by the page (to draw the form) and the server (to validate and to fall back to env).
// `env` is the variable that used to hold the value; it is still honoured when the field is empty in Settings.
const SENDER = [
  { key: "senderName", label: "Sender name", env: "SENDER_NAME", group: "Sender (pickup / return address)", required: true },
  { key: "senderCompany", label: "Sender company", env: "SENDER_COMPANY", group: "Sender (pickup / return address)" },
  { key: "senderAddress", label: "Sender address", env: "SENDER_ADDRESS", group: "Sender (pickup / return address)", required: true, wide: true },
  { key: "senderCity", label: "City", env: "SENDER_CITY", group: "Sender (pickup / return address)", required: true },
  { key: "senderState", label: "State", env: "SENDER_STATE", group: "Sender (pickup / return address)" },
  { key: "senderPincode", label: "Pincode", env: "SENDER_PINCODE", group: "Sender (pickup / return address)", required: true, kind: "pincode" },
  { key: "senderMobile", label: "Mobile (10 digits)", env: "SENDER_MOBILE", group: "Sender (pickup / return address)", required: true, kind: "mobile" },
  { key: "senderEmail", label: "Email", env: "SENDER_EMAIL", group: "Sender (pickup / return address)" },
];
const withEnv = (prefix) => SENDER.map((f) => ({ ...f, env: `${prefix}_${f.env}` }));

export const COURIER_PROVIDERS = {
  indiapost: {
    label: "India Post",
    fields: [
      { key: "baseUrl", label: "API base URL", env: "INDIAPOST_BASE_URL", group: "Account", kind: "url", wide: true,
        hint: "UAT: https://test.cept.gov.in/beextcustomer/v1 — put the production URL here after go-live." },
      { key: "username", label: "Username", env: "INDIAPOST_USERNAME", group: "Account", required: true },
      { key: "password", label: "Password", env: "INDIAPOST_PASSWORD", group: "Account", required: true, secret: true },
      { key: "balancePath", label: "Balance API path (optional)", env: "INDIAPOST_BALANCE_PATH", group: "Account", wide: true,
        hint: "Only when the courier gives you a balance API, e.g. /wallet/balance. The booking form then shows the balance. Leave empty to show nothing." },
      { key: "minBalance", label: "Minimum balance (Rs)", env: "INDIAPOST_MIN_BALANCE", group: "Account", kind: "number",
        hint: "Shipments are not created while the balance is below this amount. 0 or empty = no limit. Needs the balance path above." },
      { key: "syncHours", label: "Tracking refresh (hours)", env: "INDIAPOST_SYNC_HOURS", group: "Account", kind: "number",
        hint: "How often in-transit parcels are re-checked in the background. Applies after a server restart." },
      { key: "customerId", label: "Bulk customer ID", env: "INDIAPOST_CUSTOMER_ID", group: "Booking", required: true, kind: "number", hint: "10 digits, given by India Post." },
      { key: "dropoffOfficeId", label: "Default drop-off office ID", env: "INDIAPOST_DROPOFF_OFFICE_ID", group: "Booking", kind: "number", hint: "8 digits. Can be changed per shipment." },
      // India Post gives a separate contract ID and a separate barcode series for each product. The Speed Post keys keep their old names,
      // so what was saved before this split carries on working as Speed Post.
      { key: "contractId", label: "Contract ID (SPP)", env: "INDIAPOST_CONTRACT_ID", group: "Speed Post contract (SPP)", required: true, kind: "number", hint: "8 digits, the Speed Post contract." },
      { key: "barcodePrefix", label: "Barcode prefix", env: "INDIAPOST_BARCODE_PREFIX", group: "Speed Post contract (SPP)", required: true, kind: "prefix", hint: "2 letters of the Speed Post series, e.g. ET." },
      { key: "barcodeStart", label: "Barcode series from", env: "INDIAPOST_BARCODE_START", group: "Speed Post contract (SPP)", required: true, kind: "number", hint: "First 8-digit serial (without the check digit), e.g. 21433001." },
      { key: "barcodeEnd", label: "Barcode series to", env: "INDIAPOST_BARCODE_END", group: "Speed Post contract (SPP)", required: true, kind: "number", hint: "Last 8-digit serial, e.g. 21434000." },
      { key: "bpContractId", label: "Contract ID (IPP)", env: "INDIAPOST_BP_CONTRACT_ID", group: "Business Parcel contract (IPP)", kind: "number", hint: "8 digits, the Business Parcel contract. Leave empty if you do not book Business Parcel." },
      { key: "bpBarcodePrefix", label: "Barcode prefix", env: "INDIAPOST_BP_BARCODE_PREFIX", group: "Business Parcel contract (IPP)", kind: "prefix", hint: "2 letters of the Business Parcel series, e.g. CD." },
      { key: "bpBarcodeStart", label: "Barcode series from", env: "INDIAPOST_BP_BARCODE_START", group: "Business Parcel contract (IPP)", kind: "number", hint: "First 8-digit serial (without the check digit)." },
      { key: "bpBarcodeEnd", label: "Barcode series to", env: "INDIAPOST_BP_BARCODE_END", group: "Business Parcel contract (IPP)", kind: "number", hint: "Last 8-digit serial." },
      ...withEnv("INDIAPOST"),
    ],
  },
  delhivery_b2c: {
    label: "Delhivery B2C",
    fields: [
      { key: "baseUrl", label: "API base URL", env: "DELHIVERY_BASE_URL", group: "Account", kind: "url", wide: true,
        hint: "Leave empty to use https://track.delhivery.com" },
      { key: "apiToken", label: "API token", env: "DELHIVERY_API_TOKEN", group: "Account", secret: true,
        hint: "The usual way for Delhivery Express / Surface. If a token is saved, the username and password below are not used." },
      { key: "loginUrl", label: "Login URL (only for username login)", env: "DELHIVERY_LOGIN_URL", group: "Account", kind: "url", wide: true,
        hint: "Leave empty to use https://ltl-clients-api.delhivery.com/ums/login" },
      { key: "username", label: "Username", env: "DELHIVERY_USERNAME", group: "Account" },
      { key: "password", label: "Password", env: "DELHIVERY_PASSWORD", group: "Account", secret: true },
      { key: "pickupLocation", label: "Pickup location name", env: "DELHIVERY_PICKUP_LOCATION", group: "Pickup", required: true,
        hint: "The default pickup location, exactly as registered in your Delhivery account." },
      { key: "pickupLocations", label: "Other pickup locations", env: "DELHIVERY_PICKUP_LOCATIONS", group: "Pickup", kind: "lines", wide: true,
        hint: "One name per line, exactly as registered in Delhivery. Dispatch lets you pick any of these (or add a new one) for each shipment." },
      { key: "shipperName", label: "Shipper name", env: "DELHIVERY_SHIPPER_NAME", group: "Shipper (seller) details" },
      { key: "shipperAddress", label: "Shipper address", env: "DELHIVERY_SHIPPER_ADDRESS", group: "Shipper (seller) details", wide: true },
      { key: "shipperCity", label: "City", env: "DELHIVERY_SHIPPER_CITY", group: "Shipper (seller) details" },
      { key: "shipperState", label: "State", env: "DELHIVERY_SHIPPER_STATE", group: "Shipper (seller) details" },
      { key: "shipperPincode", label: "Pincode", env: "DELHIVERY_SHIPPER_PINCODE", group: "Shipper (seller) details", kind: "pincode",
        hint: "Used as the origin when checking delivery pincodes." },
      { key: "shipperPhone", label: "Phone", env: "DELHIVERY_SHIPPER_PHONE", group: "Shipper (seller) details" },
      { key: "shipperGst", label: "GST number", env: "DELHIVERY_SHIPPER_GST", group: "Shipper (seller) details" },
    ],
  },
  delhivery_b2b: {
    label: "Delhivery B2B",
    fields: [
      { key: "loginUrl", label: "Login URL", env: "DELHIVERY_B2B_LOGIN_URL", group: "Account", kind: "url", wide: true,
        hint: "Leave empty to use https://ltl-clients-api.delhivery.com/ums/login" },
      { key: "baseUrl", label: "API base URL", env: "DELHIVERY_B2B_BASE_URL", group: "Account", kind: "url", wide: true,
        hint: "Leave empty to use the login URL's host. Production: https://ltl-clients-api.delhivery.com — test: https://ltl-clients-api-dev.delhivery.com" },
      { key: "username", label: "Username", env: "DELHIVERY_B2B_USERNAME", group: "Account", required: true, hint: "From the B2B portal's API Setup page." },
      { key: "password", label: "Password", env: "DELHIVERY_B2B_PASSWORD", group: "Account", required: true, secret: true },
      { key: "pickupLocation", label: "Pickup location name", env: "DELHIVERY_B2B_PICKUP_LOCATION", group: "Pickup", required: true,
        hint: "The default warehouse name exactly as registered in Delhivery B2B (case and spaces matter). Not the address." },
      { key: "balancePath", label: "Balance API path (optional)", env: "DELHIVERY_B2B_BALANCE_PATH", group: "Account", wide: true,
        hint: "Only when the courier gives you a balance API, e.g. /wallet/balance. The booking form then shows the balance. Leave empty to show nothing." },
      { key: "minBalance", label: "Minimum balance (Rs)", env: "DELHIVERY_B2B_MIN_BALANCE", group: "Account", kind: "number",
        hint: "Shipments are not created while the balance is below this amount. 0 or empty = no limit. Needs the balance path above." },
      { key: "pickupLocations", label: "Other pickup locations", env: "DELHIVERY_B2B_PICKUP_LOCATIONS", group: "Pickup", kind: "lines", wide: true,
        hint: "One name per line. Dispatch lets you pick any of these (or add a new one) for each shipment." },
      ...withEnv("DELHIVERY_B2B"),
    ],
  },
};

// What the Courier Settings page offers: pick the courier first, then (for Delhivery) the service.
export const COURIER_GROUPS = [
  { id: "indiapost", label: "India Post", blurb: "Speed Post and Business Parcel", services: [{ provider: "indiapost", label: "Speed Post / Business Parcel" }] },
  {
    id: "delhivery", label: "Delhivery", blurb: "Parcels (B2C) and freight (B2B)",
    services: [
      { provider: "delhivery_b2c", label: "B2C", sub: "Express / Surface parcels" },
      { provider: "delhivery_b2b", label: "B2B", sub: "LTL / freight" },
    ],
  },
];
