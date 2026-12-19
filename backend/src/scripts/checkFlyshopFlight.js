/**
 * Read-only check of the FlyShop flight setup: wallet balance and one search. Books and pays nothing.
 * Uses the settings in force (Env management, then .env).  node src/scripts/checkFlyshopFlight.js [DEL] [BOM]
 */
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { loadEnvSettings } from '../services/envSettings.service.js';
import { flyshop, flightWallet } from '../services/providers/flight/flyshop.js';
import { daysFromToday } from '../utils/clock.js';

const [from = 'DEL', to = 'BOM'] = process.argv.slice(2);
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
const own = env.flyshop.flightUserId && env.flyshop.flightPassword;
console.log(`Flight API: ${env.flyshop.airUrl} (${flyshop.sandbox ? 'test' : 'LIVE'})`);
console.log(`Login: ${own ? 'flight login' : 'shared FlyShop login'}`);
await report('Wallet balance', async () => {
  const { ResponseHeader, Response_Header, ...rest } = await flightWallet();
  return JSON.stringify(rest);
});
await report(`Search ${from} to ${to}`, async () => {
  const date = new Date(daysFromToday(30)).toISOString().slice(0, 10);
  const flights = await flyshop.search({ from, to, date, adults: 1, children: 0, infants: 0, cabin: 'economy' });
  return `${flights.length} flights on ${date}`;
});
await mongoose.disconnect();
