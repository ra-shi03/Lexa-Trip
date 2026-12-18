const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * A 15-character GSTIN whose last character is the check digit of the other 14. The airline rejects a mistyped one
 * only at ticketing, after the money is taken, so it is checked before. (Same rule: backend/src/utils/gstin.js.)
 */
export function validGstin(value) {
  if (!/^[0-9A-Z]{15}$/.test(value)) return false;
  const sum = [...value.slice(0, 14)].reduce((total, c, i) => {
    const product = CHARS.indexOf(c) * (i % 2 ? 2 : 1);
    return total + Math.floor(product / 36) + (product % 36);
  }, 0);
  return value[14] === CHARS[(36 - (sum % 36)) % 36];
}
