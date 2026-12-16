// Pure return-quantity / status calculation (no DB). Unit-tested in test/returnCalc.test.js.

export const STATUS = {
  NOT_RETURNED: 'Not Returned',
  IN_TRANSIT: 'Return In Transit',
  PARTIALLY_RECEIVED: 'Partially Received',
  FULL_GOOD: 'Fully Received — Good',
  FULL_DAMAGED: 'Fully Damaged',
  PARTIAL_DAMAGED: 'Partially Damaged',
  PARTIALLY_RETURNED: 'Partially Returned',
  MISSING: 'Missing Items',
  WRONG: 'Wrong Product Received',
  UNDER_INSPECTION: 'Under Inspection',
};

/**
 * @param {number} dispatched  original quantity dispatched for the item
 * @param {Array<{expected:number, closed:boolean, receipts:Array<{qty:number, inspection:null|{good:number,damaged:number,wrong:number}}>}>} returns
 *
 * Definitions
 *  received     = sum of physically received units (each receipt counted once)
 *  good/damaged/wrong = sum of inspected units
 *  missing      = for CLOSED (reconciled) returns only: expected - physically accounted for
 *  outstanding  = units of the original dispatch not yet received back
 *  awaiting     = units still expected on open returns
 *
 * Status precedence: Not Returned > Return In Transit > Under Inspection > Wrong Product
 *  > Partially Received (open return still owed units) > Missing Items > Damage states
 *  > Partially Returned (all good, but fewer than dispatched) > Fully Received — Good.
 */
export function computeReturn(dispatched, returns) {
  let expected = 0, received = 0, good = 0, damaged = 0, wrong = 0, missing = 0, awaiting = 0, inspected = 0;
  for (const r of returns) {
    const got = r.receipts.reduce((s, x) => s + x.qty, 0);
    expected += r.expected;
    received += got;
    for (const x of r.receipts) {
      if (x.inspection) {
        good += x.inspection.good; damaged += x.inspection.damaged; wrong += x.inspection.wrong;
        inspected += x.inspection.good + x.inspection.damaged + x.inspection.wrong;
      }
    }
    if (r.closed) missing += Math.max(0, r.expected - got);
    else awaiting += Math.max(0, r.expected - got);
  }
  const outstanding = Math.max(0, dispatched - received);
  const totals = { dispatched, expected, received, good, damaged, wrong, missing, outstanding, awaiting, uninspected: received - inspected };

  let status;
  if (returns.length === 0) status = STATUS.NOT_RETURNED;
  else if (received === 0) status = missing > 0 ? STATUS.MISSING : STATUS.IN_TRANSIT;
  else if (received > inspected) status = STATUS.UNDER_INSPECTION;
  else if (wrong > 0) status = STATUS.WRONG;
  else if (awaiting > 0) status = STATUS.PARTIALLY_RECEIVED;
  else if (missing > 0) status = STATUS.MISSING;
  else if (damaged > 0 && good > 0) status = STATUS.PARTIAL_DAMAGED;
  else if (damaged > 0) status = STATUS.FULL_DAMAGED;
  else if (received < dispatched) status = STATUS.PARTIALLY_RETURNED;
  else status = STATUS.FULL_GOOD;
  return { status, ...totals };
}

/** Deterministic key so the same physical receipt submitted twice is recognised. */
export function receiptFingerprint({ returnShipmentId, receivedAt, qty, receivedBy }) {
  return [returnShipmentId, receivedAt, qty, String(receivedBy).trim().toLowerCase()].join('|');
}
