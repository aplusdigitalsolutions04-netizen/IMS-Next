# IMS - Changes Report

Status: sab kuch abhi uncommitted, unpushed aur undeployed hai. Koi feature, button ya field remove nahi kiya gaya.

---

## Pehle ke kaam

| Kaam | Kya bana | Haalat |
|---|---|---|
| E-commerce scanner | Amazon label OCR scanner IMS mein laaya (Phase 1 ho gaya) | Phase 1 done |
| Dispatch mail tasks | Client tracking mail aur brand warranty mail, pehle preview phir send | Bana |
| Stock transfer (C-S) | Company se company stock transfer, Billing step ke saath | Bana, UI asli browser mein untested |
| Contract groups | Groups kai companies mein share, merge, upload par group poochna | Bana |
| WhatsApp bot | whatsapp-web.js bot aur /whatsapp admin page | Bana, QR aur asli message untested |
| Contract approval workflow | Admin ke diye stages aur task sync (core) | Core bana; email, courier, draft-order baaki |
| WhatsApp service migration | IMS alerts alag whatsapp-enquery service se | Kuch bana, kuch developer ka intezaar |
| Courier / India Post / sidebar rail aur flyout | Courier settings, India Post, naya slim sidebar | Bana |

## Ab tak ke naye kaam

### 1. AI contract amount fix
- Problem: AI MRP (30000) padh raha tha, Offer Price (14500) nahi. Total 217,500 hona chahiye tha.
- Fix: `lib/aiParse.js` mein prompt badla (Offer Price lo), `fixContractAmounts()` jo ek product wale contract mein printed total se line amount milata hai.
- `ContractUpload.jsx` mein pila warning row: agar products ka jod printed total se na mile (ek aur kai products dono ke liye).
- Test: node se 30000x15 -> 14500 / 217,500 sahi aaya.

### 2. New Dispatch form - "Next" button
- Har section ke neeche "Next: <agla section> ->" button. Pehle section bhar do to agla khulta hai.
- Bug fix: Next dabane par saare sections khul jaate the. Fix: check ke dauran form ka invalid event band kiya.
- Required cheez khaali ho to message: "Fill the required details of this section first."
- File: `components/newDispatch/NewDispatch.jsx`.

### 3. Order Processing redesign
- Preview pehle HTML/PNG mein diye (do tareeke), phir tumhare kehne par **Cards view** banaya.
- Toggle button se table <-> cards. Wahi data, koi column ya button hata nahi. Choice browser mein yaad rehti hai.
- Card ka rang status ke rang jaisa (Delivered hara, Completed kala, etc.).
- Phone par 1 column.
- Filter toolbar saaf kiya (search upar, filters ek barabar line mein).
- File: `OrderTracking.jsx`, `app/globals.css`.

### 4. Har status ka alag rang (poore project mein)
- `helpers.js` mein har status ka apna rang. Naye helpers: `statusChipClass`, `statusAccentColor`.
- Courier status ke chips (jo hardcoded neele the) ab sahi rang mein.
- Laga hai: Order Processing, Dispatch, Billing, Contracts list, Order Timeline.

### 5. Filter chips aur khaali-page (empty state)
- Naye components: `FilterChips.jsx` (laga hua filter chip ki tarah dikhta, x se hat jaata), `EmptyState.jsx` (khaali list par icon, message, "Clear filters" button).
- Laga hai: Order Processing, Dispatch, Billing, Contracts, Current Stock, Returns.
- Halka animation (fade, chip pop), `prefers-reduced-motion` aur "reduce motion" preference par band.

### 6. OTP mail mein Copy
- Email Inbox mein mail ke andar OTP ke saath "Copy" button, aur upar "OTP in this mail" banner.
- OTP alag paragraph mein ya ginti spaced ("4 4 1 8 6 2") ho tab bhi pakadta hai.
- Order number, amount, saal ko OTP nahi samajhta.
- Naya `lib/client/otpDetect.js`. HTML mail ke script aur onclick hata kar safe copy script daali.

### 7. Loading skeleton, Ctrl+K, Favourites
- **Skeleton** (`Skeleton.jsx`): spinner ki jagah dhundhli patti Contracts list aur Current Stock mein.
- **Ctrl+K command bar** (Sidebar mein): page ka naam likho, Up/Down, Enter. 3+ akshar par order/serial search ka option. Sirf wahi pages jo user ko dikhte hain.
- **Favourites** (star): har page ke bagal ★, upar "Favourites" group, slim sidebar mein bhi ★ icon. Max 12, user ke saath save (`favourites` preference).
- Dark mode pehle se tha (top bar ka chaand/sooraj button), naya kuch nahi banaya.

### 8. Scanned PDF error fix
- Problem: scanned PDF par "Could not extract text from PDF" error.
- Fix: text na mile to PDF ke pages ki tasveer (PNG) banakar AI ko dikhate hain. Naya `lib/pdfToImage.js`.
- Laga hai (5 jagah): Order Processing auto-fill (`ai/parse-file`), Contracts upload (`contracts/parse`), C-S billing invoice (`stock-transfers/[id]/read-invoice`), Stock In invoice (`Inventory/ParseInvoice`), E-way bill number (`ai/parse-eway`).
- Test: scan jaisi PDF se sahi PNG bani.

## Kaise check hua
- Lint: 0 errors (sirf purani warnings).
- Production build (clean copy): pass (exit 0), aakhri build saare badlaav ke baad.
- Node tests: amount fix, OTP detect, PDF-to-image.
- **Asli browser mein nahi dekha**: login ke peeche hai. Cards, rang, chips, empty state, Ctrl+K, favourites, OTP copy, scanned PDF ka AI jawab, aur Dispatch ka Next button, ye sab tumhe ek baar chala kar dekhna hoga.
