import { processQueue, checkSentStatuses } from '../services/messaging/messaging.service.js';
import { sendCheckinReminders } from '../services/messaging/reminders.js';
import { sendAbandonedReminders } from '../services/messaging/abandoned.js';
import { emitBookingEvent } from '../services/messaging/booking.events.js';
import { expireHolds, settleSupplierCharges, retrySupplierHolds } from '../services/booking.service.js';
import { checkWallets } from '../services/supplierWallet.service.js';
import { reconcile } from '../services/reconciliation.service.js';
import { syncNewCities } from '../services/supplierHotels.service.js';
import { publishScheduled } from '../services/seo/content.service.js';
import { startTelegram, processTelegram } from '../services/telegram/bot.js';
import Booking from '../models/Booking.js';
import { toDay } from '../utils/helpers.js';

import { today } from '../utils/clock.js';
/**
 * Lightweight in-process scheduler (single instance).
 * For multi-instance deployments move these to a queue (BullMQ/Agenda) or a single cron worker.
 */
const jobs = [
  { name: 'expire-payment-holds', everyMs: 60_000, run: expireHolds },
  { name: 'retry-supplier-holds', everyMs: 5 * 60_000, run: retrySupplierHolds }, // paid bookings waiting for the supplier; never refunds
  { name: 'check-supplier-wallets', everyMs: 10 * 60_000, run: checkWallets }, // warns the team when a FlyShop wallet is low
  { name: 'send-messages', everyMs: 10_000, run: processQueue }, // WhatsApp + email queue
  { name: 'message-status', everyMs: 60_000, run: checkSentStatuses }, // rejected WhatsApp messages → failed (+ email backup)
  { name: 'checkin-reminders', everyMs: 15 * 60_000, run: sendCheckinReminders },
  { name: 'abandoned-visits', everyMs: 5 * 60_000, run: sendAbandonedReminders },
  { name: 'publish-scheduled-seo', everyMs: 60_000, run: publishScheduled },
  { name: 'telegram-publish', everyMs: 3_000, run: processTelegram },
  { name: 'api-hotels-new-cities', everyMs: 60_000, run: syncNewCities },
  { name: 'flight-cancellation-charges', everyMs: 30 * 60_000, run: settleSupplierCharges }, // money-free: only records the refund amount
  // payment reconciliation: these jobs never move money (see services/reconciliation.service.js)
  { name: 'payments-self-heal', everyMs: 10 * 60_000, run: async () => (await reconcile({ type: 'selfheal', askGateway: true }))?.repaired },
  { name: 'payments-full-check', everyMs: 60 * 60_000, run: async () => (await reconcile({ type: 'full', askGateway: true }))?.repaired },
  {
    name: 'auto-complete-stays',
    everyMs: 60 * 60_000,
    run: async () => {
      // Stays whose checkout date has passed without a manual check-out are marked completed
      const due = { type: 'hotel', status: { $in: ['confirmed', 'checked_in'] }, checkOut: { $lt: today() } };
      const ending = await Booking.find(due).distinct('_id');
      const r = await Booking.updateMany(
        { ...due, _id: { $in: ending } },
        { $set: { status: 'completed' }, $push: { statusHistory: { status: 'completed', by: 'system', note: 'Auto-completed after checkout date', at: new Date() } } },
      );
      // stays paid at the property are taken as collected once completed (vendors mark no-shows before that)
      await Booking.updateMany({ paymentMethod: 'at_property', paymentStatus: 'pending', status: 'completed', vendorPayoutAmount: { $ne: 0 } }, { paymentStatus: 'paid' });
      // channel bookings are completed too, but their guests hear from the channel
      for await (const b of Booking.find({ _id: { $in: ending }, status: 'completed', source: { $ne: 'channel' } }).cursor()) await emitBookingEvent('booking.completed', b);
      return r.modifiedCount;
    },
  },
];

export function startScheduler() {
  startTelegram();
  for (const job of jobs) {
    const tick = async () => {
      try {
        const n = await job.run();
        if (n) console.log(`[job:${job.name}] processed ${n}`);
      } catch (e) {
        console.error(`[job:${job.name}]`, e.message);
      }
    };
    setTimeout(tick, job.name === 'payments-full-check' ? 20_000 : 5_000); // the two payment jobs must not start together
    setInterval(tick, job.everyMs).unref();
  }
}
