import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePage } from './parse.js';

const INVOICE = `Order Number:   405-4570774-9509105   Invoice Number :   IN-9382
Invoice Date :   21.10.2026
Sl. Unit Net Tax Tax Tax Total
Description   Qty
No  Price   Amount Rate Type Amount Amount
TRIMAX 2 CT POUCH - 1 BLUE, 1 BLACKI Lightweight Roller Pen With
1
Comfortable Grip for Extra Smooth Writing I School and Office Stationery
IGST
₹92.37   1   ₹92.37 18%   ₹16.63 ₹109.00
| 0.5mm Tip Size | B0BD2941YW ( Trimax-1Blue+1Black )
HSN:9608
Shipping Charges   ₹42.37   ₹42.37 18%   IGST   ₹7.63   ₹50.00
TOTAL:
₹24.26 ₹159.00`;

test('invoice page: item amount, shipping and invoice total', () => {
  const p = parsePage(INVOICE);
  assert.equal(p.orderId, '405-4570774-9509105');
  assert.equal(p.items.length, 1);
  assert.equal(p.items[0].sku, 'Trimax-1Blue+1Black');
  assert.equal(p.items[0].quantity, 1);
  assert.equal(p.items[0].unit_price, 92.37);
  assert.equal(p.items[0].total_amount, 109);
  assert.equal(p.shipping_charges, 50);
  assert.equal(p.invoice_total, 159);
});

test('invoice page with discount column and quantity 3', () => {
  const p = parsePage(`Order Number: 402-5550124-0877100
Description Discount Qty
No Price Amount Rate Type Amount Amount
Kangaro 23/24-H Staple Pin | B00KW6AYSU (
1
IGST
₹84.75   -₹4.24   3   ₹241.53   18%   ₹43.47   ₹285.00
Kangaro-Pin-23/24-P1 )
TOTAL:
₹43.47 ₹285.00`);
  assert.equal(p.items[0].quantity, 3);
  assert.equal(p.items[0].total_amount, 285);
  assert.equal(p.invoice_total, 285);
  assert.equal(p.items[0].sku, 'Kangaro-Pin-23/24-P1');
});

test('scanned label text: dashes with spaces in the Order ID, AWB line, ship date', () => {
  const p = parsePage('AWB 374681443211\nShip To:\nOrder Id: 404 \u2014 3439739 \u2014 8785164\nShip Date: 23/10/2026');
  assert.equal(p.orderId, '404-3439739-8785164');
  assert.equal(p.awb, '374681443211');
  assert.equal(p.date, '2026-10-23');
});

test('customer name: the invoice shipping address wins, the label is only a fallback', () => {
  const invoice = parsePage('Tax Invoice\nSold By : Billing Address :\nTARUN SHARMA c n raju\nPAN No: ETCPS8746E\nShipping Address :\nGST Registration No: 06ETCPS8746E1ZB\nc n raju\nDynamic QR Code:\nc n raju\nSai lakshmi enclave\nOrder Number: 404-8063513-2365945   Invoice Number : IN-9324');
  assert.equal(invoice.customer, 'c n raju');
  const label = parsePage('AWB 374584713053\nShip To: 26/10\n\u00a2 Nn raju ww\nSai lakshmi enclave\nOrder Id: 404 \u2014 8063513 \u2014 2365945');
  assert.equal(label.customer, 'Nn raju ww');
  assert.equal(parsePage('nothing useful here').customer, null);
});
