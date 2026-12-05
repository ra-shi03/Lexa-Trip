/** "+919876543210" from what people type; null when it can't be a phone number. India (+91) is assumed. */
export function toE164(raw) {
  const text = String(raw ?? '').trim();
  if (!/^\+?[\d\s()-]+$/.test(text)) return null;
  let digits = text.replace(/\D/g, '');
  if (text.startsWith('+') || digits.startsWith('00')) {
    digits = digits.replace(/^00/, '');
    return digits.length >= 10 && digits.length <= 15 ? `+${digits}` : null;
  }
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) return `+91${digits}`;
  return digits.length === 12 && digits.startsWith('91') ? `+${digits}` : null;
}

export const isEmail = (v) => /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(String(v ?? '').trim());

export function maskRecipient(to = '') {
  if (to.includes('@')) {
    const [user, domain] = to.split('@');
    return `${user.slice(0, 2)}***@${domain}`;
  }
  return to.length > 4 ? `${'*'.repeat(to.length - 4)}${to.slice(-4)}` : '****';
}
