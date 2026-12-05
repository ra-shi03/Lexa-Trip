import { parts } from '../../utils/clock.js';

/** Is this hour (platform time) inside the quiet window? The window may run past midnight (21 → 9). */
export function isQuiet({ quietFrom, quietTo }, at = new Date()) {
  const { hour } = parts(at);
  return quietFrom < quietTo ? hour >= quietFrom && hour < quietTo : hour >= quietFrom || hour < quietTo;
}
