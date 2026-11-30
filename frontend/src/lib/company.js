/** Business setup values as shown to guests (footer, support, contact page, vouchers). */
export const companyAddress = (c) => (c?.address || c?.state || c?.pincode ? [c.address, c.state, c.pincode, c.country].filter(Boolean).join(', ') : '');

export const whatsappLink = (number = '') => {
  const digits = number.replace(/\D/g, '');
  return `https://wa.me/${digits.length === 10 ? `91${digits}` : digits}`;
};

export const telLink = (number = '') => `tel:${number.replace(/[^\d+]/g, '')}`;
