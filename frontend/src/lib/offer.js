/** A code chosen on the Offers page, picked up by hotel checkout so the guest needn't retype it */
const KEY = 'lt_offer';
export const rememberOffer = (code) => { try { sessionStorage.setItem(KEY, code); } catch { /* private mode: they can paste it */ } };
export const rememberedOffer = () => { try { return sessionStorage.getItem(KEY) || ''; } catch { return ''; } };
export const forgetOffer = () => { try { sessionStorage.removeItem(KEY); } catch { /* nothing stored */ } };

/** Clipboard with a fallback for pages opened without https (e.g. testing on a phone over the network) */
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  const box = Object.assign(document.createElement('textarea'), { value: text });
  box.style.position = 'fixed';
  box.style.opacity = '0';
  document.body.appendChild(box);
  box.select();
  const ok = document.execCommand('copy');
  box.remove();
  return ok;
}
