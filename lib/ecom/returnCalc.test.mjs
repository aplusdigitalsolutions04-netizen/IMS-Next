import test from 'node:test';
import assert from 'node:assert/strict';
import { computeReturn, STATUS } from './returnCalc.js';

const R = (expected, receipts, closed = false) => ({ expected, closed, receipts });
const rc = (qty, g, d, w = 0) => ({ qty, inspection: g === null ? null : { good: g, damaged: d, wrong: w } });

test('no returns', () => assert.equal(computeReturn(5, []).status, STATUS.NOT_RETURNED));
test('registered, nothing received -> in transit (even if carrier says delivered)', () =>
  assert.equal(computeReturn(5, [R(5, [])]).status, STATUS.IN_TRANSIT));
test('received but not inspected -> under inspection', () =>
  assert.equal(computeReturn(5, [R(5, [rc(5, null)])]).status, STATUS.UNDER_INSPECTION));
test('complete good', () => {
  const c = computeReturn(5, [R(5, [rc(5, 5, 0)])]);
  assert.equal(c.status, STATUS.FULL_GOOD); assert.equal(c.outstanding, 0);
});
test('all damaged', () => assert.equal(computeReturn(3, [R(3, [rc(3, 0, 3)])]).status, STATUS.FULL_DAMAGED));
test('mixed good and damaged', () => {
  const c = computeReturn(10, [R(10, [rc(10, 6, 4)])]);
  assert.equal(c.status, STATUS.PARTIAL_DAMAGED); assert.equal(c.good, 6); assert.equal(c.damaged, 4);
});
test('partial receipt on open return -> partially received with outstanding', () => {
  const c = computeReturn(10, [R(10, [rc(4, 4, 0)])]);
  assert.equal(c.status, STATUS.PARTIALLY_RECEIVED); assert.equal(c.outstanding, 6); assert.equal(c.awaiting, 6);
});
test('two receipts on one return add up', () => {
  const c = computeReturn(10, [R(10, [rc(4, 4, 0), rc(6, 6, 0)])]);
  assert.equal(c.status, STATUS.FULL_GOOD); assert.equal(c.received, 10);
});
test('closed with shortfall -> missing items', () => {
  const c = computeReturn(10, [R(10, [rc(7, 7, 0)], true)]);
  assert.equal(c.status, STATUS.MISSING); assert.equal(c.missing, 3);
});
test('closed, nothing ever received -> missing', () =>
  assert.equal(computeReturn(2, [R(2, [], true)]).status, STATUS.MISSING));
test('wrong product', () => assert.equal(computeReturn(2, [R(2, [rc(2, 0, 0, 2)])]).status, STATUS.WRONG));
test('only part of dispatch returned, all good -> partially returned', () => {
  const c = computeReturn(10, [R(3, [rc(3, 3, 0)])]);
  assert.equal(c.status, STATUS.PARTIALLY_RETURNED); assert.equal(c.outstanding, 7);
});
test('multiple return AWBs', () => {
  const c = computeReturn(6, [R(2, [rc(2, 2, 0)]), R(4, [rc(4, 1, 3)])]);
  assert.equal(c.status, STATUS.PARTIAL_DAMAGED); assert.equal(c.received, 6);
});
