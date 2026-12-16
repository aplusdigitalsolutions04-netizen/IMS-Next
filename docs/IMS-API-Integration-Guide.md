# IMS API — Integration Guide (Hinglish)

> **Status:** ye guide API ke v1 design par likhi hai. API abhi build nahi hui hai. Poora technical detail `IMS-External-API-Reference.md` me hai; ye guide usi ko aasaan bhasha me samjhati hai.

Ye guide un logon ke liye hai jo apna software (WhatsApp bot, website, ERP) IMS se jodna chahte hain. Isse aap IMS se order, tracking, dispatch aur stock ki jaankari **padh** sakte hain. v1 me kuch likha ya badla nahi ja sakta.

---

## 1. Ye kaam kaise karta hai (ek line me)

Aapka software IMS ko ek **request** bhejta hai (jaise "is phone number ke order dikhao"), IMS **jawab** deta hai (JSON me order ki jaankari). Har request ke saath ek **API key** jaati hai, jisse IMS pehchanta hai ki aap kaun ho.

```
Customer  →  Aapka app (WhatsApp bot)  →  IMS API  →  Order ki jaankari  →  Customer
```

---

## 2. Shuru karne se pehle (ek baar ka kaam)

1. **IMS online hona chahiye.** Bahar ka software tabhi jud sakta hai jab IMS ek HTTPS address par chale (jaise `https://ims.aapkicompany.com`). Sirf apne computer par chalne se kaam nahi chalega.
2. **API key banwao.** IMS me admin **Settings → API Keys** me jaake nayi key banaye:
   - Naam do (jaise "WhatsApp Bot").
   - Company chuno. Ek key sirf ek company ka data dekhti hai.
   - Mode chuno:
     - **Customer mode**: customer se baat karne wale app ke liye. Kam jaankari, verification ke saath.
     - **Trusted mode**: sirf aapke apne bharose ke software ke liye. Zyada jaankari.
   - Scopes chuno (kya padh sakti hai): `orders.read`, `tracking.read`, `stock.read`.
3. **Key ko turant copy karke surakshit rakho.** Poori key **sirf ek baar** dikhti hai. Kho gayi to nayi banani padegi.
4. Key ko kabhi code me seedha mat likho aur kisi ko chat me mat bhejo. Server ke "environment variable" me rakho.

---

## 3. Pehla test

Key sahi chal rahi hai ya nahi, ye dekhne ke liye:

```bash
curl https://ims.aapkicompany.com/api/external/v1/ping \
  -H "x-api-key: AAPKI_KEY"
```

Sahi jawab aisa aata hai:

```json
{ "success": true, "data": { "company": "A Plus Digital", "mode": "customer" } }
```

`401` aaye to key galat ya band hai.

---

## 4. Customer ka order dhoondhna (sabse zaroori kaam)

Endpoint: `POST /api/external/v1/orders/lookup`

Customer se aap ya to **phone number** puchho ya **Order ID**. Dono me se jo mile wo bhejo:

```bash
curl -X POST https://ims.aapkicompany.com/api/external/v1/orders/lookup \
  -H "x-api-key: AAPKI_KEY" \
  -H "Content-Type: application/json" \
  -d '{"phone":"9876543210"}'
```

ya

```bash
-d '{"orderId":"OD123"}'
```

### Jawab me kitni jaankari milegi?

| Customer ne diya | IMS ka jawab | `verification` |
|---|---|---|
| Phone jo order me likha hai, wahi | Poori jaankari (address, invoice no., tracking, items) | `full` |
| Sirf Order ID (ya phone match nahi hua) | Sirf status, courier, tracking, dates, items. Address sirf shehar + pincode, phone nahi | `limited` |

Isliye jab `verification` = `limited` ho, to customer ko poora address mat dikhana. Wo IMS khud nahi bhejta.

Agar kuch na mile to jawab `404 order_not_found` aata hai. Isme "phone galat hai" ya "order hai par phone alag" nahi bataya jaata, taaki koi andaaze se orders na dhoondh sake.

---

## 5. Tracking dikhana

Order milne ke baad customer ko ye dikha sakte ho (jawab me `shipment` hissa):

| Field | Matlab |
|---|---|
| `courier` | Courier ka naam |
| `trackingId` | AWB / tracking number |
| `trackingUrl` | Click karke tracking dekhne ka link |
| `logisticsStatus` | Abhi kahan hai (In Transit, Delivered...) |
| `dispatchDate` | Kab bheja gaya |
| `lastDeliveryDate` | Delivery ki aakhri tay date |
| `deliveredDate` | Kab pahuncha (khali = abhi nahi) |

Sirf tracking chahiye to `GET /orders/OD123/tracking` bhi use kar sakte ho.

---

## 6. WhatsApp bot ka udaharan (flow)

```
Customer:  "Mera order kahan hai?"
Bot:       "Apna registered phone number ya Order ID bhejiye."
Customer:  "9876543210"
Bot:       →  POST /orders/lookup  {"phone":"9876543210"}
IMS:       →  2 orders, verification = full
Bot:       "Aapke 2 orders hain: 1) OD123 – Dispatched  2) OD124 – Pending. Kaunsa dekhna hai?"
Customer:  "1"
Bot:       "OD123 Delhivery se bheja gaya (20 Oct). Tracking: DL998877. Link: https://..."
```

Agar customer phone nahi yaad kare aur Order ID bheje:

```
Customer:  "OD123"
Bot:       →  POST /orders/lookup  {"orderId":"OD123"}
IMS:       →  1 order, verification = limited
Bot:       "OD123 ka status: Dispatched. Delhivery, tracking DL998877."
           (address nahi dikhana)
Customer:  "Address badalna hai"
Bot:       "Iske liye humari team se sampark kijiye."
```

### Node.js me chhota udaharan

```js
async function findOrders({ phone, orderId }) {
  const res = await fetch(`${process.env.IMS_URL}/api/external/v1/orders/lookup`, {
    method: "POST",
    headers: { "x-api-key": process.env.IMS_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ phone, orderId }),
  });
  const body = await res.json();
  if (!body.success) {
    if (body.error.code === "order_not_found") return null;     // customer ko "nahi mila" bolo
    if (body.error.code === "rate_limited") throw new Error("Thodi der baad try karein");
    throw new Error(body.error.code);
  }
  return body.data; // { verification, orders }
}
```

### Python me

```python
import os, requests

def find_orders(phone=None, order_id=None):
    r = requests.post(
        os.environ["IMS_URL"] + "/api/external/v1/orders/lookup",
        headers={"x-api-key": os.environ["IMS_KEY"]},
        json={"phone": phone, "orderId": order_id},
        timeout=15,
    )
    body = r.json()
    return body["data"] if body["success"] else None
```

---

## 7. Stock aur items (agar `stock.read` scope ho)

- `GET /stock?hideZero=true` : jin items ka stock 0 hai unhe chhod kar current stock.
- `GET /items?q=woody` : item/variant dhoondhna.

Ye zyada tar aapke apne (trusted) software ke liye hai, customer-facing app ke liye nahi.

---

## 8. Galtiyan aur unka matlab

| Code | Matlab | Kya karein |
|---|---|---|
| `invalid_api_key` (401) | Key galat, band ya header me nahi hai | Key aur `x-api-key` header check karo |
| `forbidden_scope` (403) | Key ko ye kaam karne ki ijazat nahi | Admin se scope badhwao |
| `ip_not_allowed` (403) | Key sirf kuch IP se chalti hai | Apne server ka IP admin ko do |
| `invalid_request` (400) | Phone/Order ID bhejna bhool gaye | Request body check karo |
| `order_not_found` (404) | Koi order nahi mila | Customer ko dobara details dene bolo |
| `rate_limited` (429) | Bahut zyada requests ya galat koshishein | `Retry-After` seconds ruko, phir try karo |
| `server_error` (500) | IMS me dikkat | `requestId` IMS team ko bhejo |

Har jawab me ek `requestId` hota hai. Kuch gadbad ho to wahi number bhejo, usse IMS ke log me turant mil jaata hai.

---

## 9. Limits aur suraksha ke niyam

- Har key ki **limit** hoti hai (shuru me 60 requests/minute). Jawab ke header `X-RateLimit-Remaining` me bacha hua dikhta hai.
- Galat phone/Order ID baar-baar bhejne par temporary roak lag jaati hai.
- Customer mode me **price, internal remarks, hold reason** kabhi nahi milte.
- Key leak ho jaaye to turant admin se **revoke** karwa ke nayi banwao.
- Customer ka phone ya address apne logs/chat me poora save mat karo jab tak zaroori na ho.

---

## 10. Aksar puchhe sawal

**Kya main order badal ya cancel kar sakta hoon?** Nahi, v1 sirf padhne ke liye hai.

**Kya ek hi key kai companies ke liye chalegi?** Nahi, ek key = ek company. Doosri company ke liye alag key banao.

**Kya WhatsApp ke alawa bhi use ho sakta hai?** Haan. API kisi bhi software ke liye ek jaisi hai: website, ERP, mobile app, Google Sheet script.

**Customer ko jawab mil gaya par phone ya address galat dikh raha hai?** Wo IMS ke order me jo likha hai wahi hai. Order IMS me sudhaaro.

**Agle version me kya aayega?** Webhook (IMS khud status badalte hi aapko khabar bheje), e-commerce orders, invoice PDF link, aur likhne wale (write) kaam. Poori list Reference doc ke "Not in v1" hisse me hai.

---

## 11. Jodne ka checklist

- [ ] IMS HTTPS address par online hai
- [ ] API key banayi, company aur mode tay kiya, scopes chune
- [ ] Key server ke environment variable me rakhi (code me nahi)
- [ ] `/ping` se key test ki
- [ ] `/orders/lookup` phone se aur Order ID se, dono test kiye
- [ ] `limited` jawab me address/phone customer ko nahi dikhaya
- [ ] `404`, `429` aur `500` par bot ka sahi message hai
