/**
 * Business setup (Admin → Team & system → Business setup, master admin only): the company behind the platform
 * (`settings.company`) and how guests reach support (`settings.brand.support*`). Printed on vouchers, emails and footers.
 */
import { ApiError } from '../utils/ApiError.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const text = (value, max) => String(value ?? '').trim().slice(0, max);
const need = (value, label) => { if (!value) throw ApiError.badRequest(`Enter the ${label}`); };
const check = (value, pattern, message) => { if (value && !pattern.test(value)) throw ApiError.badRequest(message); };

export function cleanCompany(input = {}) {
  const c = {
    name: text(input.name, 120), email: text(input.email, 120).toLowerCase(), country: text(input.country, 60),
    phoneCode: text(input.phoneCode, 5) || '+91', phone: text(input.phone, 15).replace(/[\s-]/g, ''),
    address: text(input.address, 300), state: text(input.state, 60), pincode: text(input.pincode, 10).toUpperCase(),
    gstin: text(input.gstin, 15).toUpperCase(), cin: text(input.cin, 21).toUpperCase(),
  };
  need(c.name, 'company name'); need(c.email, 'company email'); need(c.country, 'region'); need(c.phone, 'phone number'); need(c.state, 'state'); need(c.pincode, 'pincode');
  const india = c.country === 'India';
  check(c.email, EMAIL, 'Enter a valid company email');
  check(c.phoneCode, /^\+\d{1,4}$/, 'Choose a valid country code');
  check(c.phone, c.phoneCode === '+91' ? /^[1-9]\d{9}$/ : /^\d{6,14}$/, c.phoneCode === '+91' ? 'Enter a 10-digit phone number' : 'Enter a valid phone number');
  check(c.pincode, india ? /^[1-9]\d{5}$/ : /^[A-Z0-9 -]{3,10}$/, india ? 'Enter a 6-digit pincode' : 'Enter a valid postal code');
  check(c.gstin, /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Enter a valid GSTIN (e.g. 08ABCDE1234F1Z5)');
  check(c.cin, /^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/, 'Enter a valid CIN (21 characters, e.g. U63040RJ2024PTC012345)');
  return c;
}

/** Support contacts live in `brand`; the rest of the brand object passes through untouched. */
export function cleanSupport(brand = {}) {
  const out = { ...brand };
  const rules = {
    supportEmail: [EMAIL, 'Enter a valid support email', 120],
    supportPhone: [/^\+?[\d\s-]{7,20}$/, 'Enter a valid support phone, e.g. +91 98765 43210', 20],
    whatsapp: [/^\+?[\d\s-]{10,20}$/, 'Enter a valid WhatsApp number, e.g. +91 98765 43210', 20],
    supportHours: [/.*/, '', 80],
  };
  for (const [key, [pattern, message, max]] of Object.entries(rules)) {
    if (out[key] === undefined) continue;
    out[key] = text(out[key], max);
    check(out[key], pattern, message);
  }
  return out;
}

/** One line naming the seller, for emails and server-rendered pages. Empty until Business setup is filled in. */
export function sellerLine(company = {}) {
  if (!company.name) return '';
  const address = [company.address, company.state, company.pincode, company.country].filter(Boolean).join(', ');
  return [company.name, address, company.gstin && `GSTIN ${company.gstin}`, company.cin && `CIN ${company.cin}`].filter(Boolean).join(' · ');
}
