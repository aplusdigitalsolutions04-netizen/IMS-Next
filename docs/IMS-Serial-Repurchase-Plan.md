# Serial Number Re-purchase: Implementation Plan

> **Status:** plan for approval. Nothing is built yet. Nothing will be committed or pushed until you say so.

## 1. What you asked for

1. A serial number that was **sold** and is now **bought back** gets a **new entry**.
2. The **old entry (the sale) stays separate** and untouched.
3. When the serial number is **searched**, the system shows both: *"You sold this serial earlier, and you have re-purchased it now."*

## 2. The idea in one picture

```
Serial SN123
 ├─ Entry 1 (old)  Purchased 10 Jan  →  Sold to Ramesh, Order OD55, Invoice INV-90   [Dispatched]   ← never changed
 └─ Entry 2 (new)  Re-purchased 25 Oct from Ramesh, rate ₹4,000, Stock In SI-77       [Available]    ← new record
```

Both entries have the same serial number but are two different records, each with its own ID, status and history.
The old order, invoice and dispatch keep pointing at Entry 1, so nothing in the past can break.

## 3. How it works for the user

| Step | What the user does | What the system does |
|---|---|---|
| 1 | Opens **Stock In** and enters the serial number as usual | If the serial was sold (Dispatched / Sold) it is **accepted** instead of "Serial already exists". The line is tagged **Re-purchase** and shows who it was sold to, which order and when |
| 2 | Chooses the vendor (the customer it comes back from) and enters the rate | Vendor Master is searched; a missing customer can be created on the spot |
| 3 | Saves the draft | A new staged serial record is saved with a link to the old entry. The old entry is not touched |
| 4 | **Finalizes** the Stock In | The new entry becomes **Available** with godown, landing price and vendor. Stock +1. It is a normal purchase line in Purchase reports and payables |
| 5 | Later searches the serial | Sees both entries and the timeline (section 6) |
| 6 | Reverts or deletes the re-purchase | Only the new entry is removed. The old sale stays exactly as it was |

## 4. Rules

| Situation | Result |
|---|---|
| All existing entries of the serial are **Dispatched / Sold** | Re-purchase allowed |
| Any entry is **Available**, **Damaged**, **In Transit (transfer)**, or staged in another draft | Blocked with a clear message (it would create double stock) |
| Same serial entered **twice in one batch** | Blocked |
| The sold entry was **already re-purchased once** and sold again | Allowed again (a serial can have many sales and many purchases; each re-purchase links to the latest sale) |
| Re-purchase is reverted **after the serial was sold again** | Blocked with a message (the new entry is no longer Available) |
| Serial sold in **another company** | Not considered; serials are checked per company, as today |
| Customer returns the goods through the **Returns screen** | Unchanged. That flow brings the same entry back to Available and is **not** a purchase |
| Stock Transfer: company B sends back a serial company A sold earlier | Works as a re-purchase for A (new entry) |

## 5. Data changes

**One new column** on `inventorystockinserial` (added by the app on first use, like the other self-migrations):

| Column | Meaning |
|---|---|
| `repurchaseOfGuid` | `NULL` for a normal serial. For a re-purchase entry: the guid of the **old (sold) entry** it follows. Indexed |

No new table. No existing row is changed or migrated. There are no duplicate serials in the database today, and the table has no unique rule on serial number, so two rows with the same number are allowed.

**One shared rule** (a new helper `lib/serialRepurchase.js`) answers "can this serial be bought again, and what was it before?". Every screen that checks "serial already exists" uses this one helper, so the rule cannot drift between screens.

## 6. Search: what the user sees

When a serial number is searched (dashboard search and the serial history popup):

```
SN123
  NOW        Available · Re-purchased from Ramesh Traders on 25 Oct 2026 · ₹4,000 · Godown: Main · Stock In SI-77
  EARLIER    Sold to Ramesh Traders on 12 Mar 2026 · Order OD55 · Invoice INV-90 · Dispatch #123

  Timeline   10 Jan Purchased (SI-12)  →  12 Mar Sold (OD55)  →  25 Oct Re-purchased (SI-77)
```

- Newest entry first; the current status is always on top.
- If the serial was sold again after the re-purchase, the top card shows that sale and the re-purchase moves into the earlier list.
- The history popup of a serial lists the movements of **all** its entries together, so one timeline tells the whole story.

## 7. Where the code changes

| Area | Files | Change |
|---|---|---|
| Stock In save | `app/Inventory/SaveStockInSerials` | Accept a sold serial: stage a new row with `repurchaseOfGuid`; return the previous-sale details for display |
| Stock In finalize | `app/Inventory/FinalizeStockIn` | Already acts only on the line's own rows, so it works unchanged. Verified by test; the movement history gets "Re-purchased from X" |
| Revert / delete | `RevertStockIn`, `DeleteStockIn`, `DeleteStockInDetail`, `DeleteStockInSerial` | Affect only the new entry; revert is blocked if it is no longer Available |
| Stock In screen | `components/stockIn/StockIn.jsx`, `GetStockInSerials`, `GetStockInDetails` | "Re-purchase" tag and previous-sale info in the serial popup; vendor helper |
| "Already exists" checks | `AddVariantSerial`, `EditVariantSerial`, `api/serials` (create, bulk, upload-excel, edit), `api/serials/bulk` | Use the shared rule: sold entries do not count as duplicates. Item Master adding keeps its message but says "use Stock In to re-purchase a sold serial" |
| Lookups by serial number | `api/returns/lookup`, `Inventory/SearchOrderForReturn`, `api/fbf-fba/*` (add-stock, return, return-lookup, sell-out), dispatch / order serial pick | Always choose the **current (Available / latest) entry** and never the old sold one |
| Duplicate-serials admin page | `api/admin/duplicate-serials` | Do not list a linked old + new pair as a duplicate |
| Search | `api/search`, dashboard page, serial history (`api/serials/[id]/history`) | Return all entries of a serial; draw the NOW / EARLIER cards and timeline |
| Stock Transfer | `lib/stockTransfer.js` (approve) | The "serial already exists" check ignores Dispatched / Sold entries and links the new entry |
| Movement log | `serialmovements` | New events "Purchased" and "Re-purchased" are written for the new entry |

## 8. Phases

| Phase | Deliverable | Notes |
|---|---|---|
| 1 | Shared rule + `repurchaseOfGuid` column + Stock In save / finalize / revert / delete | Tested on a throwaway copy of the tables first |
| 2 | Audit and fix every lookup by serial number (section 7) | The part that needs most care, because code that assumed "one number = one row" must now pick the current entry |
| 3 | Stock In screen: tag, previous-sale info, vendor helper | |
| 4 | Search: NOW / EARLIER cards and the timeline | |
| 5 | Stock Transfer and duplicate-serials page adjustments | |

## 9. Test checklist

1. Sell a serial, re-purchase it, finalize: old order and dispatch unchanged, two entries exist, the new one is Available, stock +1, the purchase shows in Stock In list and reports.
2. Revert and delete the re-purchase draft: the new entry goes, the old sale stays, stock is correct.
3. Re-purchase a serial that is Available / Damaged: still blocked. The same serial twice in one batch: blocked.
4. Re-purchase, sell again, then try to revert the re-purchase: blocked with a clear message.
5. Sell the re-purchased serial: the dispatch uses the new entry; the old order is untouched.
6. Search the serial after: re-purchase, and after a second sale. NOW / EARLIER cards and the timeline are correct.
7. Returns screen, FBF/FBA screens and order pick find the right entry when the serial number exists twice.
8. Duplicate-serials page does not flag a linked pair, but still flags a true duplicate.
9. Stock Transfer back to the company that sold the serial: approve works and creates the new entry.
10. The production build, lint and the existing test suites still pass.

## 10. Risks and how they are handled

| Risk | Handling |
|---|---|
| Code that assumes one row per serial number picks the old sold row | Phase 2 audit of all lookups, one shared helper, and tests with a serial that exists twice |
| Wrong re-purchase of a unit that is really still in stock | Only Dispatched / Sold serials qualify; anything else is blocked |
| Warranty or invoice of the old sale gets mixed with the new entry | The old order keeps pointing at the old entry by its own ID; nothing is edited |
| Reports counting two rows for one serial | Stock counts use only Available entries; a sold old entry was never counted as stock |

## 11. Defaults chosen (tell me if you want any changed)

1. **Vendor = the customer** it comes back from; a missing customer can be created in Stock In.
2. **The re-purchase rate is entered manually** by the user.
3. A re-purchased serial becomes **Available** on finalize. If it is damaged, mark it Damaged afterwards through the normal flow.
4. The **Returns screen stays as it is** (it is for goods returned by a customer, not a new purchase).
5. The search shows the new cards in this work (not in a later phase).
6. Dispatch photos, return verification and wider search keys (AWB, invoice, customer) are **not** part of this plan.
