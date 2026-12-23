/**
 * Read-only check of the FlyShop bus setup: wallet balance and one search. Books and pays nothing.
 * Uses the settings in force (Env management, then .env).  node src/scripts/checkFlyshopBus.js [Indore] [Bhopal]
 */
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { loadEnvSettings } from '../services/envSettings.service.js';
import { flyshop, busWallet } from '../services/providers/bus/flyshop.js';
import { daysFromToday } from '../utils/clock.js';

const [from = 'Indore', to = 'Bhopal'] = process.argv.slice(2);
const report = async (label, fn) => {
  try {
    console.log(`OK    ${label}: ${await fn()}`);
  } catch (e) {
    console.log(`FAIL  ${label}: ${e.detail || e.message}`);
    process.exitCode = 1;
  }
};

await mongoose.connect(env.mongoUri);
await loadEnvSettings();
const own = env.flyshop.busUserId && env.flyshop.busPassword;
console.log(`Bus API: ${env.flyshop.busUrl} (${flyshop.sandbox ? 'test' : 'LIVE'})`);
console.log(`Wallet:  ${env.flyshop.busTradeUrl || env.flyshop.tradeUrl}`);
console.log(`Login:   ${own ? 'bus login' : 'shared FlyShop login'}   IP sent: ${env.flyshop.ipAddress}   BUS_PROVIDER: ${env.busProvider}`);
await report('Wallet balance', async () => {
  const { ResponseHeader, Response_Header, ...rest } = await busWallet();
  return JSON.stringify(rest);
});
await report(`Search ${from} to ${to}`, async () => {
  const date = new Date(daysFromToday(14)).toISOString().slice(0, 10);
  const buses = await flyshop.search({ from, to, date });
  return `${buses.length} buses on ${date}`;
});
await mongoose.disconnect();
