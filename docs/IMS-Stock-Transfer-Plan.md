# Stock Transfer (Company to Company) — Plan

> **Status:** plan. Abhi build nahi hua hai. "Haan, shuru karo" milte hi kaam shuru hoga.

Ek company (A) se doosri company (B) ko stock bhejna: A item chunti hai, Billing invoice banata hai/upload karta hai, B check karke approve karti hai, tab B ka stock badhta hai.

---

## 1. Poora flow

| # | Kaun | Kya hota hai | Status |
|---|---|---|---|
| 1 | A ka user | Kya transfer karna hai chunta hai: item, quantity, serial no. (serial wale items), aur kis company (B) ko | `Draft` |
| 2 | A ka user | **"Billing ko bhejo"** dabata hai. Usi waqt chune hue items ka stock A me **hold** ho jaata hai | `With Billing` |
| 3 | Billing | Transfer ki details bharta hai: **Invoice (compulsory)** file, invoice no., date. **Challan aur E-way bill optional.** Har **model ke saamne price** bharta hai | `Billed` |
| 4 | Apne aap | A ka hold hat kar asli **Stock Out** hota hai | `In Transit` |
| 5 | Apne aap | B ke Stock In me ek **pending entry** banti hai: vendor = A, invoice no., date, items, serial no., model-wise price. Stock abhi nahi judta | `Awaiting Approval` |
| 6 | B ka user | Item, model, serial same hain ya nahi, check karta hai. **Approve** ya **Reject** | `Received` / `Returned` |
| 7 | Apne aap | Approve par B ka stock badhta hai (serial aur price ke saath) | |

Approve karne ki permission jis user ke paas hogi wahi kar sakega.

---

## 2. B ki check screen

- Side-by-side: **A ne kya bheja** vs **B ko kya mila**: item, model, quantity, serial no.
- Har serial ke aage tick. Jo mila use tick karo.
- Sab sahi ho to **Approve**.
- Kuch galat ho to **Reject** with reason (jaise "serial 3 nahi mila", "model galat").

---

## 3. Reject hone par

1. B reason likhta hai.
2. Stock A ko **wapas** aa jaata hai.
3. B ki pending Stock In entry band ho jaati hai.
4. Billing ki list me transfer **"Returned"** tag ke saath, **reason ke saath** dikhta hai.
5. Billing ya A sudhaar ke dobara bhej sakte hain.

---

## 4. Dono companies me data

- Ek hi transfer record (`TRF-0001`): A, B, items, serial, model-wise price, files, status, aur history.
- A ko **"Bheje gaye"**, B ko **"Aane wale"** dikhta hai.
- Invoice, challan aur e-way bill ki files dono dekh sakte hain.
- Dono ki stock history me "transfer se" likha aata hai.
- B ke Stock In me price wahi aata hai jo Billing ne model-wise bhara.

---

## 5. Stock ka hisaab (kab kya hota hai)

| Moment | A ka stock | B ka stock |
|---|---|---|
| Draft | koi asar nahi | koi asar nahi |
| Billing ko bheja | **hold** (kisi aur order/dispatch me nahi chunega) | koi asar nahi |
| Billing poori (invoice upload) | hold hatke **Stock Out** | pending entry (abhi nahi judta) |
| B ne approve kiya | — | **badhta hai** |
| B ne reject kiya | **wapas** aata hai | pending entry band |
| A ne cancel kiya (Billing se pehle) | hold khulta hai | — |

---

## 6. Naya kya banega

- **Stock Transfer** menu: New Transfer, With Billing, In Transit, Awaiting Approval, Done, Returned.
- **Billing screen** me Transfer ka tab: invoice, challan, e-way bill upload, model-wise price.
- **Stock In** me "Awaiting approval" ka naya status (purani entries par koi asar nahi).
- **Permissions:** Transfer banana, Billing ka kaam, Approve karna.
- Files, baaki attachments ki tarah, Drive/uploads me.
- Stock Out/Stock In ka maujooda shared code dobara use hoga; naya hisaab alag se nahi banega.

---

## 7. Banane ka kram

1. Tables aur hisaab: hold, Stock Out, pending Stock In, reject/approve (testing database par test ke saath).
2. New Transfer screen aur Billing ka upload screen.
3. B ka check aur approve/reject screen, aur list.
4. Permissions aur menu.

**Dhyan:** login karke screen par click karke main khud nahi dekh sakta. Isliye hisaab testing database par pakka karunga, aur screens ko build aur lint se check karunga.

---

## 8. Tay ho chuke faisle

| Sawal | Faisla |
|---|---|
| Stock kab hold ho | "Billing ko bhejna" par hi |
| Reject par | Stock wapas A ko, Billing ko reason ke saath dikhe |
| Billing me kya compulsory | Invoice compulsory; challan aur e-way bill optional |
| Price | Billing model-wise price bharta hai, wahi B ke Stock In me aata hai |
| Approve kaun kare | Jis user ke paas permission ho |
