import test from "node:test";
import assert from "node:assert/strict";
import { normalizeInvoice, checkParty, matchInvoiceItems } from "./invoiceCheck.js";

const beta = { guid: "b", name: "Beta Traders Pvt Ltd", gstNumber: "29BBBBB0000B1Z5", additionalGstNumbers: ["27BBBBB0000B1Z5 (M)"] };
const gamma = { guid: "g", name: "Gamma Co", gstNumber: "07GGGGG1111G1Z5", additionalGstNumbers: [] };
const alpha = { guid: "a", name: "Alpha Pvt Ltd", gstNumber: "27AAAAA0000A1Z5", additionalGstNumbers: [] };
const all = [alpha, beta, gamma];

test("normalizeInvoice cleans dates, numbers and empty lines", () => {
  const n = normalizeInvoice({ invoiceNumber: " INV-9 ", invoiceDate: "2026-10-28T00:00:00", buyerName: "", totalAmount: "1,25,000.50", items: [{ description: " Printer X ", quantity: "3", unitPrice: "12,000" }, { description: "" }] });
  assert.equal(n.invoiceNumber, "INV-9");
  assert.equal(n.invoiceDate, "2026-10-28");
  assert.equal(n.buyerName, null);
  assert.equal(n.totalAmount, 125000.5);
  assert.equal(n.items.length, 1);
  assert.deepEqual([n.items[0].quantity, n.items[0].unitPrice], [3, 12000]);
  assert.equal(normalizeInvoice({ invoiceDate: "28/10/2026" }).invoiceDate, null); // not a date the form can use
});

test("buyer check: GSTIN of the expected company matches (also an additional GSTIN with its branch note)", () => {
  assert.equal(checkParty({ name: "Whatever Name", gstin: "29BBBBB0000B1Z5" }, beta, all).status, "match");
  assert.equal(checkParty({ name: null, gstin: "27BBBBB0000B1Z5" }, beta, all).status, "match");
});

test("buyer check: the GSTIN decides even when the name looks right", () => {
  const r = checkParty({ name: "Beta Traders Pvt Ltd", gstin: "07GGGGG1111G1Z5" }, beta, all);
  assert.equal(r.status, "mismatch");
  assert.equal(r.other, "Gamma Co"); // it is addressed to another of our companies
});

test("buyer check: no GSTIN read, so the name is used (either way round)", () => {
  assert.equal(checkParty({ name: "BETA TRADERS", gstin: null }, beta, all).status, "match");
  const r = checkParty({ name: "Gamma Co.", gstin: null }, beta, all);
  assert.equal(r.status, "mismatch");
  assert.equal(r.other, "Gamma Co");
  assert.equal(checkParty({ name: "Some Outside Firm", gstin: null }, beta, all).other, null);
});

test("nothing read from the invoice is 'unknown', not a mismatch", () => {
  assert.equal(checkParty({ name: null, gstin: null }, beta, all).status, "unknown");
  assert.equal(checkParty({ name: "  ", gstin: "garbage" }, beta, all).status, "unknown");
});

test("items: pair by model code or full model name, with the invoice price", () => {
  const items = [
    { guid: "i1", itemName: "Printer X", variantName: "PX-100", qty: 3 },
    { guid: "i2", itemName: "Toner T", variantName: "TT-10", qty: 4 },
  ];
  const lines = [
    { description: "Toner T TT-10 cartridge black", quantity: 4, unitPrice: 250 },
    { description: "Laser Printer X, model PX-100 with 1 year warranty", quantity: 2, unitPrice: 12000 },
  ];
  const m = matchInvoiceItems(items, lines);
  assert.deepEqual(m.map((x) => [x.itemGuid, x.matched, x.price, x.qtyDiffers]), [["i1", true, 12000, true], ["i2", true, 250, false]]);
  assert.equal(m[0].invoiceQty, 2);
});

test("items: an unclear or missing line is left for the user, and a line is used once", () => {
  const items = [
    { guid: "i1", itemName: "Printer", variantName: "PX-100", qty: 1 },
    { guid: "i2", itemName: "Printer", variantName: "PX-200", qty: 1 },
    { guid: "i3", itemName: "Cable", variantName: "CB-5", qty: 1 },
  ];
  const lines = [{ description: "Printer PX-100", quantity: 1, unitPrice: 10 }, { description: "Printer PX-200", quantity: 1, unitPrice: 20 }];
  const m = matchInvoiceItems(items, lines);
  assert.deepEqual(m.map((x) => [x.matched, x.price]), [[true, 10], [true, 20], [false, null]]);
  // two lines that both fit equally well: not guessed
  const twin = matchInvoiceItems([{ guid: "x", itemName: "Printer", variantName: "ZZ", qty: 1 }], [{ description: "Printer black", unitPrice: 1 }, { description: "Printer white", unitPrice: 2 }]);
  assert.equal(twin[0].matched, false);
});
