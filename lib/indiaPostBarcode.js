// Department of Posts barcode: 2-letter prefix + 8-digit serial + check digit + "IN" (13 characters).
// Check digit = weighted modulus 11 over the 8 serial digits, weights 8 6 4 2 3 5 9 7.
const WEIGHTS = [8, 6, 4, 2, 3, 5, 9, 7];

export function checkDigit(serial8) {
  const digits = String(serial8).padStart(8, "0").split("").map(Number);
  const sum = digits.reduce((acc, d, i) => acc + d * WEIGHTS[i], 0);
  const rem = sum % 11;
  if (rem === 0) return 5;
  if (rem === 1) return 0;
  return 11 - rem;
}

export function buildBarcode(prefix, serial) {
  const s8 = String(serial).padStart(8, "0");
  if (!/^[A-Z]{2}$/.test(prefix) || s8.length !== 8) throw new Error("Invalid barcode prefix or serial");
  return `${prefix}${s8}${checkDigit(s8)}IN`;
}
