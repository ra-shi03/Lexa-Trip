/**
 * Check of the FlyShop HOTEL API that writes a log file to send to FlyShop. Step 5 asks FlyShop to HOLD a room (HotelTempBooking) with
 * the two guests you name; nothing is paid and no wallet money moves, and the hold is never ticketed. FlyShop sees these names
 * on its side, so there are no built-in ones: without them step 5 is skipped.
 * Uses the settings in force (Env management, then .env). The password is never written to the log.
 *   node src/scripts/checkFlyshopHotel.js [City] [daysAhead] [nights] --guest "Ms First Last" --guest2 "Mr First Last" --phone 98XXXXXXXX --email name@example.com
 * Log: backend/logs/flyshop-hotel-check-<time>.log
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { loadEnvSettings } from '../services/envSettings.service.js';
import { getSettings } from '../services/settings.service.js';
import { HOLD_GAP_MS, hotelJson, newRequestId, parseOffers, tempBooking } from '../services/providers/hotel/flyshop.js';

const { values: given, positionals } = parseArgs({ allowPositionals: true, options: { guest: { type: 'string' }, guest2: { type: 'string' }, phone: { type: 'string' }, email: { type: 'string' } } });
const [city = 'Goa', ahead = '30', nights = '1'] = positionals;
/** "Ms First Last" → { title, name }, or null when a part is missing */
const person = (s) => { const m = /^(Mr|Mrs|Ms)\s+(\S+\s+\S.*)$/.exec(String(s || '').trim()); return m && { title: m[1], name: m[2] }; };
const guest = person(given.guest);
const guest2 = person(given.guest2);
const named = guest && guest2 && /^[6-9]\d{9}$/.test(given.phone || '') && /^\S+@\S+\.\S+$/.test(given.email || '');
const dir = path.resolve('logs');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `flyshop-hotel-check-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
const out = fs.createWriteStream(file);
const log = (s = '') => { out.write(`${s}\n`); console.log(s); };
const mask = (o) => JSON.parse(JSON.stringify(o, (k, v) => (/^password$/i.test(k) ? '********' : v)));
// FlyShop compares the keys across these replies, so they are kept whole
const clip = (s, n = 500_000) => (s.length > n ? `${s.slice(0, n)}\n… [${s.length - n} more characters cut]` : s);
const results = [];

async function step(name, url, body, timeout = 60000) {
  log(`\n===== ${name} =====`);
  log(`Time (UTC): ${new Date().toISOString()}`);
  log(`POST ${url}`);
  // the hotel service is sent its own spelling of "/", and the log shows exactly that
  const hotel = url.startsWith(env.flyshop.hotelUrl);
  log(`Request body:\n${hotel ? hotelJson(mask(body), 2) : JSON.stringify(mask(body), null, 2)}`);
  const t0 = Date.now();
  let verdict;
  let json = null;
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: hotel ? hotelJson(body) : JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
    const raw = await res.text();
    log(`Answer: HTTP ${res.status} ${res.statusText} in ${Date.now() - t0} ms, ${raw.length} characters, content-type ${res.headers.get('content-type')}`);
    log(`Response body:\n${clip(raw)}`);
    try { json = JSON.parse(raw); } catch { /* not JSON */ }
    if (!res.ok) verdict = `FAIL  HTTP ${res.status}`;
    else if (!json) verdict = 'FAIL  answer is not JSON';
    else {
      const h = json.ResponseHeader || json.Response_Header || {};
      const code = h.ErrorCode ?? h.Error_Code;
      const ok = code === '0000' || (String(h.StatusId ?? h.Status_Id) === '11' && !code);
      verdict = ok ? 'OK' : `FAIL  supplier error ${code ?? '(none)'}: ${h.ErrorInnerException || h.Error_InnerException || h.ErrorDesc || h.Error_Desc || 'refused'}`;
    }
  } catch (e) {
    log(`No answer after ${Date.now() - t0} ms: ${e.name}: ${e.message}${e.cause ? ` (${e.cause.code || e.cause.message})` : ''}`);
    verdict = `FAIL  no answer (${e.cause?.code || e.message})`;
  }
  log(`Result: ${verdict}`);
  results.push([name, verdict]);
  return verdict === 'OK' ? json : null;
}

await mongoose.connect(env.mongoUri);
await loadEnvSettings();
const { company } = await getSettings();
await mongoose.disconnect();

const f = env.flyshop;
const requestId = newRequestId(); // one id for the whole flow, as FlyShop requires
const auth = (key = 'AuthHeader') => ({ [key]: { IPAddress: f.ipAddress, Password: f.password, RequestId: requestId, UserId: f.userId } });
let publicIp = 'unknown';
try { publicIp = (await (await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(8000) })).text()).trim(); } catch { /* offline */ }

log('FlyShop HOTEL API check');
log(`Run at (UTC): ${new Date().toISOString()}`);
log(`Hotel API:    ${f.hotelUrl}`);
log(`Trade API:    ${f.tradeUrl}`);
log(`User id:      ${f.userId || '(not set)'}`);
log(`RequestId (same in every call): ${requestId}`);
log(`IPAddress sent in requests: ${f.ipAddress}`);
log(`This server's public IP:    ${publicIp}`);
log(`HOTEL_PROVIDER in force:    ${env.hotelProvider || '(empty)'}`);
if (!f.userId || !f.password) { log('\nFAIL  FlyShop user id / password are not set (Admin → Developer → Env management).'); process.exitCode = 1; out.end(); process.exit(1); }

const day = (n) => new Date(Date.now() + n * 86400000);
const us = (d) => `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()}`;
const checkIn = day(Number(ahead));
const checkOut = day(Number(ahead) + Number(nights));
log(`Test stay: ${city}, check-in ${us(checkIn)}, check-out ${us(checkOut)} (MM/DD/YYYY), 1 room, 2 adults`);

await step('1. Wallet balance (GetBalance)', `${f.tradeUrl}/GetBalance`, { Auth_Header: { IP_Address: f.ipAddress, Password: f.password, Request_Id: requestId, UserId: f.userId, IMEI_Number: '' } }, 20000);

const names = await step('2. Destination search (HotelSearchbyName)', `${f.hotelUrl}/HotelSearchbyName`, { ...auth(), SearchInput: city.toLowerCase() }, 30000);
const dest = (names?.DestinationList || []).find((d) => d.Key === 'City');
let hotels = null;
if (dest) {
  hotels = await step('3. Hotel search (HotelSearch)', `${f.hotelUrl}/HotelSearch`, {
    ...auth(), Origin: dest.Label, Key: dest.Key, CheckInDate: us(checkIn), CheckOutDate: us(checkOut),
    HotelRoomDetail: [{ AdultCount: '2', ChildCount: '0', Child1Age: '0', Child2Age: '0' }], RoomCount: '1', TravelType: dest.CountryCode === 'IN' ? 0 : 1,
  }, 90000);
} else if (names) { log(`\nStep 3 skipped: no city named "${city}" in the destination list.`); results.push(['3. Hotel search (HotelSearch)', 'SKIPPED  no destination found']); }
else { log('\nStep 3 skipped: the destination search failed.'); results.push(['3. Hotel search (HotelSearch)', 'SKIPPED  step 2 failed']); }

const searchedAt = Date.now();
const first = hotels?.HotelDetails?.[0];
if (hotels) log(`\nHotels in the first answer: ${(hotels.HotelDetails || []).length}, MoreHotels: ${hotels.MoreHotels}`);
let step4 = null;
if (first) step4 = await step('4. Hotel details & rates (HotelDetails)', `${f.hotelUrl}/HotelDetails`, { ...auth(), HotelKey: first.HotelKey, SearchKey: hotels.SearchKey }, 60000);
else { log('\nStep 4 skipped: no hotel to ask details for.'); results.push(['4. Hotel details & rates (HotelDetails)', 'SKIPPED  step 3 gave no hotel']); }

// 5. HOLD one room for the guests named on the command line, exactly as the booking page does (needs the company address and PIN code from Business setup)
const details = step4;
const offer = details && parseOffers(details, 1)[0];
if (offer && named) {
  const key = { s: hotels.SearchKey, h: details.HotelKey || first.HotelKey, r: offer.rateplanId, c: offer.recommendationId };
  const body = { AuthHeader: auth().AuthHeader, ...tempBooking(key, { reference: 'LEXA-API-CHECK', rooms: 1, adults: 2, guest: { ...guest, phone: given.phone, email: given.email }, otherGuests: [guest2], agency: { address: company?.address, pincode: company?.pincode } }) };
  log(`\nHotelKey used in step 5 is the one returned by ${details.HotelKey ? 'HotelDetails (step 4)' : 'HotelSearch (step 3): HotelDetails returned none'}`);
  log(`HotelKey from HotelSearch:  ${hotelJson(first.HotelKey)}`);
  log(`HotelKey from HotelDetails: ${hotelJson(details.HotelKey || '(none)')}`);
  log(`HotelKey sent to TempBooking: ${hotelJson(body.HotelKey)}`);
  log(`\nRoom chosen for the hold: ${offer.roomName} / ${offer.planName}, total Rs ${offer.total} (booked by ${offer.recommendationId ? 'RecommendationID' : 'RateplanId'})`);
  const wait = searchedAt + HOLD_GAP_MS - Date.now(); // FlyShop refuses a temp booking that follows its search too closely
  if (wait > 0) await new Promise((done) => { setTimeout(done, wait); });
  await step('5. Hold a room (HotelTempBooking)', `${f.hotelUrl}/HotelTempBooking`, body, 60000);
} else if (offer) { log('\nStep 5 skipped: give the guests with --guest "Ms First Last" --guest2 "Mr First Last" --phone --email.'); results.push(['5. Hold a room (HotelTempBooking)', 'SKIPPED  no guest details given']); }
else { log('\nStep 5 skipped: no sellable room found.'); results.push(['5. Hold a room (HotelTempBooking)', 'SKIPPED  step 4 gave no room']); }

log('\n===== SUMMARY =====');
results.forEach(([n, v]) => log(`${v.startsWith('OK') ? 'OK     ' : v.startsWith('SKIPPED') ? 'SKIPPED' : 'FAIL   '} ${n}${v === 'OK' ? '' : ` — ${v.replace(/^(FAIL|SKIPPED)\s+/, '')}`}`));
const failed = results.some(([, v]) => v.startsWith('FAIL'));
log(failed ? '\nOVERALL: NOT WORKING' : results.some(([, v]) => v.startsWith('SKIPPED')) ? '\nOVERALL: INCOMPLETE' : '\nOVERALL: WORKING');
log(`Log file: ${file}`);
process.exitCode = failed ? 1 : 0;
out.end();
