/**
 * Sends a test notification to ONE vendor (bell + push on their devices). Nobody else is contacted.
 *   node src/scripts/notifyVendor.js vendor@lexatrip.com [new_booking|booking_confirmed|payout_paid|plain] ["Title"] ["Body"]
 * `new_booking` also makes an open partner app ring (public/opening-message-tone.mp3). It writes to the database in MONGO_URI,
 * which is the live one when .env points there: use a test vendor's email.
 */
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { loadEnvSettings } from '../services/envSettings.service.js';
import { notify } from '../services/notification/notification.service.js';
import Vendor from '../models/Vendor.js';
import PushToken from '../models/PushToken.js';

const [email, kind = 'new_booking', title, body] = process.argv.slice(2);
if (!email) { console.log('Usage: node src/scripts/notifyVendor.js <vendor email> [new_booking|booking_confirmed|payout_paid|plain] ["Title"] ["Body"]'); process.exit(1); }

const SAMPLES = {
  new_booking: { type: 'new_booking', title: 'New booking', body: 'LT2612101 · Pink City Courtyard · 28 Dec, 2 nights', link: '/vendor/bookings' },
  booking_confirmed: { type: 'booking_confirmed', title: 'Booking confirmed', body: 'Asha Verma · Deluxe Room · 28 Dec', link: '/vendor/bookings' },
  payout_paid: { type: 'payout_paid', title: 'Payout sent', body: '₹48,000 paid to your bank account', link: '/vendor/earnings' },
  plain: { type: 'test', title: 'Test notification', body: 'If you can read this, notifications work.', link: '/vendor/notifications' },
};
const sample = SAMPLES[kind];
if (!sample) { console.log(`Unknown kind "${kind}". Use: ${Object.keys(SAMPLES).join(', ')}`); process.exit(1); }

await mongoose.connect(env.mongoUri);
await loadEnvSettings();
const vendor = await Vendor.findOne({ email: email.toLowerCase().trim() }).select('_id businessName status').lean();
if (!vendor) { console.log(`No vendor with email ${email}`); await mongoose.disconnect(); process.exit(1); }
const devices = await PushToken.countDocuments({ recipientType: 'vendor', recipient: vendor._id });
await notify({ recipientType: 'vendor', recipient: vendor._id, title: title || sample.title, body: body || sample.body, type: sample.type, data: { link: sample.link } });
await new Promise((r) => setTimeout(r, 2500)); // the push is sent in the background
console.log(`Sent "${title || sample.title}" to ${vendor.businessName || email} (${vendor.status}) · bell: yes · push devices registered: ${devices}`);
await mongoose.disconnect();
