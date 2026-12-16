# IMS External API — Reference (v1)

> **Status: specification.** This document defines the v1 contract. The endpoints are not implemented yet; it is the agreed design the build will follow. Any change to it must be made here first.

A general-purpose, read-only HTTP/JSON API for reading order, tracking, dispatch and stock data from IMS. It is not tied to any one client: a WhatsApp bot, an ERP, a website or an internal tool all use the same endpoints with their own API key.

- **Base URL:** `https://<your-ims-host>/api/external/v1`
- **Format:** JSON (UTF-8). All timestamps are ISO 8601 in UTC; plain dates are `YYYY-MM-DD`.
- **Versioning:** the version is in the path. A new version gets a new path (`/v2`); `/v1` keeps working.
- **Transport:** HTTPS only.

---

## 1. Authentication

Send the key in the `x-api-key` header on every request.

```
x-api-key: ims_live_9f3c1a...
```

- Keys are created by an IMS admin in **Settings → API Keys**. The full key is shown **once**; IMS stores only a hash.
- One key belongs to **one company** and only ever sees that company's data.
- A key can be revoked or rotated at any time; a revoked key returns `401`.

### Scopes

| Scope | Allows |
|---|---|
| `orders.read` | `/orders`, `/orders/{orderId}` |
| `tracking.read` | `/orders/{orderId}/tracking` |
| `stock.read` | `/stock`, `/items` |

A call outside the key's scopes returns `403 forbidden_scope`.

### Key mode

| Mode | Intended for | What it sees |
|---|---|---|
| `customer` | Client-facing apps (e.g. WhatsApp bot) | Only the order(s) that pass verification (section 4); reduced fields; no prices |
| `trusted` | Your own internal software | Any order of the company; full fields (prices only if the key also has the *prices* option) |

Never give a `trusted` key to a system that talks to end customers.

---

## 2. Conventions

### Success envelope

```json
{
  "success": true,
  "data": { },
  "meta": { "page": 1, "limit": 20, "total": 57 },
  "requestId": "req_01HZX3..."
}
```

`meta` appears only on list endpoints.

### Error envelope

```json
{
  "success": false,
  "error": { "code": "order_not_found", "message": "No order matches the given details." },
  "requestId": "req_01HZX3..."
}
```

### Error codes

| HTTP | `code` | Meaning |
|---|---|---|
| 400 | `invalid_request` | Missing or malformed parameter |
| 401 | `invalid_api_key` | Key missing, wrong or revoked |
| 403 | `forbidden_scope` | Key lacks the scope for this endpoint |
| 403 | `ip_not_allowed` | Key has an IP allow-list and the caller is not on it |
| 403 | `verification_failed` | Customer mode: phone/order ID did not verify |
| 404 | `order_not_found` | No matching order (also returned when verification fails, so callers cannot probe which orders exist) |
| 429 | `rate_limited` | Too many requests, or too many failed verifications |
| 500 | `server_error` | Unexpected error; quote `requestId` to support |

### Pagination

List endpoints take `page` (default 1) and `limit` (default 20, max 100).

### Rate limits

Each key has a per-minute limit (default 60). Every response carries:

```
X-RateLimit-Limit: 60
X-RateLimit-Remaining: 57
X-RateLimit-Reset: 1761650400      (unix seconds)
```

When exceeded: `429` with `Retry-After` (seconds).

### Logging

Every call is logged (key, endpoint, status, time) in IMS. Request bodies containing phone numbers are logged masked.

---

## 3. Endpoints

### 3.1 `GET /ping`
Checks the key. No scope needed.

```json
{ "success": true, "data": { "company": "A Plus Digital", "mode": "customer", "scopes": ["orders.read","tracking.read"] } }
```

### 3.2 `POST /orders/lookup`  — scope `orders.read`
The main call for client-facing apps. Verifies the caller and returns matching orders.

**Body**

| Field | Type | Notes |
|---|---|---|
| `phone` | string | Customer phone, any format (`+91 98765 43210`, `9876543210`); compared on the last 10 digits |
| `orderId` | string | Exact order ID |
| `awb` | string | Exact tracking ID / AWB |

At least one of `phone`, `orderId`, `awb`.

**Verification result (customer mode)**

| Given | Result | Level |
|---|---|---|
| `phone` matches the order's contact / alt-contact number | Order(s) of that phone | `full` |
| `orderId` (or `awb`) only, phone absent or not matching | That one order | `limited` |

Returns `data.verification` = `"full"` or `"limited"` so the client knows how much it received. Trusted keys always get `"trusted"`.

**Response** — a list of order objects (section 5):

```json
{
  "success": true,
  "data": {
    "verification": "full",
    "orders": [ { "orderId": "OD123", "status": "Dispatched", "...": "..." } ]
  }
}
```

### 3.3 `GET /orders`  — scope `orders.read`, trusted mode only
Browse/search orders.

| Query | Notes |
|---|---|
| `phone`, `orderId`, `awb` | Filters |
| `status` | e.g. `Pending`, `Dispatched`, `Delivered`, `On Hold` |
| `from`, `to` | Order date range, `YYYY-MM-DD` |
| `page`, `limit` | Pagination |

Customer-mode keys get `403 forbidden_scope` here; they use `/orders/lookup`.

### 3.4 `GET /orders/{orderId}`  — scope `orders.read`
One order. Customer mode additionally requires `?phone=` (full) — without it the order is returned as `limited`.

### 3.5 `GET /orders/{orderId}/tracking`  — scope `tracking.read`
Shipment progress only.

```json
{
  "success": true,
  "data": {
    "orderId": "OD123",
    "courier": "Delhivery",
    "trackingId": "DL998877",
    "trackingUrl": "https://www.delhivery.com/track/package/DL998877",
    "logisticsStatus": "In Transit",
    "dispatchDate": "2026-10-20",
    "lastDeliveryDate": "2026-10-26",
    "deliveredDate": null
  }
}
```

`trackingUrl` is built from the courier's link template in IMS and is `null` if the courier has none.

### 3.6 `GET /items`  — scope `stock.read`
Item / variant list (for matching SKUs). Query: `q`, `page`, `limit`.

### 3.7 `GET /stock`  — scope `stock.read`
Current stock per item/variant. Query: `q`, `hideZero=true` (leave out items at 0), `page`, `limit`.

```json
{ "itemName": "Flair Woody Red", "variant": "P10", "available": 42 }
```

---

## 4. Verification and privacy rules (customer mode)

1. **Exact match only** — no partial order IDs, no wildcards.
2. **Phone** is normalised to its last 10 digits and compared with the order's contact and alternate contact numbers.
3. **Order ID alone** is accepted when the phone does not match (e.g. the order was placed by someone else), but the answer is `limited`.
4. **Failed attempts are throttled** per key and per caller phone/IP; repeated failures return `429`.
5. A failed lookup always answers `404 order_not_found`, never "wrong phone" — callers cannot learn which orders exist.
6. Optional second factor (configurable per key): require the **invoice number** or the last 4 digits of the phone for `limited` access to show anything beyond status.

### Fields by level

| Field | `full` | `limited` | `trusted` |
|---|:-:|:-:|:-:|
| orderId, status, orderDate | ✔ | ✔ | ✔ |
| courier, trackingId, trackingUrl, logisticsStatus | ✔ | ✔ | ✔ |
| dispatchDate, lastDeliveryDate, deliveredDate | ✔ | ✔ | ✔ |
| items (name, variant, quantity) | ✔ | ✔ | ✔ |
| customerName | ✔ | first name only | ✔ |
| shippingAddress | ✔ | city + pincode only | ✔ |
| phone, email | masked (`98XXXXXX10`) | ✘ | ✔ |
| invoiceNumber, invoiceDate | ✔ | ✘ | ✔ |
| prices / payments | ✘ | ✘ | only with *prices* option |
| remarks, hold reason (internal) | ✘ | ✘ | ✔ |

---

## 5. Order object

```json
{
  "orderId": "OD123",
  "platform": "Amazon",
  "status": "Dispatched",
  "orderDate": "2026-10-18",
  "customerName": "Rahul Sharma",
  "shippingAddress": "12, MG Road, Pune, Maharashtra 411001",
  "phone": "98XXXXXX10",
  "invoiceNumber": "INV-2026-0451",
  "invoiceDate": "2026-10-20",
  "items": [
    { "name": "Flair Woody Red", "variant": "P10", "quantity": 2 }
  ],
  "shipment": {
    "courier": "Delhivery",
    "trackingId": "DL998877",
    "trackingUrl": "https://www.delhivery.com/track/package/DL998877",
    "logisticsStatus": "In Transit",
    "dispatchDate": "2026-10-20",
    "lastDeliveryDate": "2026-10-26",
    "deliveredDate": null
  },
  "installation": null
}
```

`installation` is filled when the order has an installation (status and date).

### Status values

`Pending` · `Processing` · `Dispatched` · `In Transit` · `Delivered` · `On Hold` · `Cancelled` · `Returned`. Clients should treat unknown values as plain text, since IMS may add statuses.

---

## 6. Examples

### curl

```bash
curl -X POST https://ims.example.com/api/external/v1/orders/lookup \
  -H "x-api-key: ims_live_9f3c1a..." \
  -H "Content-Type: application/json" \
  -d '{"phone":"+91 98765 43210"}'
```

### Node.js

```js
const res = await fetch("https://ims.example.com/api/external/v1/orders/lookup", {
  method: "POST",
  headers: { "x-api-key": process.env.IMS_KEY, "Content-Type": "application/json" },
  body: JSON.stringify({ orderId: "OD123" }),
});
const body = await res.json();
if (!body.success) throw new Error(body.error.code);
console.log(body.data.verification, body.data.orders);
```

### Python

```python
import os, requests
r = requests.post(
    "https://ims.example.com/api/external/v1/orders/lookup",
    headers={"x-api-key": os.environ["IMS_KEY"]},
    json={"phone": "9876543210"},
    timeout=15,
)
body = r.json()
print(body["data"]["verification"] if body["success"] else body["error"]["code"])
```

---

## 7. Not in v1 (planned)

- Write endpoints (create transfer, update order) — new scope `*.write`
- E-commerce (label-import) orders by AWB
- Webhooks: IMS pushes status changes to a URL you register
- Invoice PDF link
- Dedicated OpenAPI file and Postman collection (generated from this document)

## 8. Change log

| Date | Change |
|---|---|
| 2026-10-28 | Initial v1 specification |
