import crypto from 'node:crypto';
import { env } from '../config/env.js';
import Booking from '../models/Booking.js';
import { Notification } from '../models/Misc.js';
import { getSettings } from './settings.service.js';
import { notify } from './notification/notification.service.js';
import { walletBalance } from './providers/hotel/flyshop.js';
import { busLogin, busTradeUrl } from './providers/bus/flyshop.js';
import { flightLogin, flightTradeUrl } from './providers/flight/flyshop.js';
import { emitWalletLow, emitSupplierWait } from './messaging/booking.events.js';

/**
 * The prepaid FlyShop wallet(s) that pay for hotels, buses and flights. Hotels, buses and flights may share one wallet
 * or have their own login (and so their own wallet); a wallet is shown once, with the products it pays for.
 * Team only: balances are never sent to a guest or a sub-admin.
 */
const REPEAT_HOURS = 2; // a booking that still waits is mentioned again after this long

/** Every wallet in use, one entry each */
function wallets() {
  const list = [];
  const add = (product, on, login, trade) => {
    if (!on || !login?.userId || !trade) return;
    const key = `${login.userId}|${trade}`;
    let w = list.find((x) => x.key === key);
    if (!w) list.push((w = { key, id: crypto.createHash('sha1').update(key).digest('hex').slice(0, 10), login, trade, products: [], test: /\buat\./.test(trade) }));
    w.products.push(product);
  };
  add('Hotels', env.hotelProvider === 'flyshop', env.flyshop, env.flyshop.tradeUrl);
  add('Buses', env.busProvider === 'flyshop', busLogin(), busTradeUrl());
  add('Flights', env.flightProvider === 'flyshop', flightLogin(), flightTradeUrl());
  return list;
}

export const lowBalanceLevel = async () => Number((await getSettings()).integrations?.wallet?.lowBalance) || 0;

/** For the admin page and the dashboard banner */
export async function walletOverview({ fresh = false } = {}) {
  const level = await lowBalanceLevel();
  const rows = await Promise.all(wallets().map(async (w) => {
    const r = await walletBalance(w.login, w.trade, { fresh });
    return {
      id: w.id,
      label: w.products.join(' · '),
      test: w.test, // FlyShop's test server: its money is made up, so it never raises an alert
      balance: r.error === undefined ? r.balance : null,
      error: r.error,
      checkedAt: r.at,
      low: !w.test && r.error === undefined && r.balance < level,
    };
  }));
  const waiting = await Booking.countDocuments({ status: 'pending_approval', 'supplierHold.reason': 'wallet' });
  return { lowBalance: level, wallets: rows, waiting };
}

/** Admin bell + push, once per `hours` for the same thing */
async function alertTeam({ type, key, title, body, hours }) {
  const since = new Date(Date.now() - hours * 3600_000);
  if (await Notification.exists({ recipientType: 'admin', type, 'data.key': key, createdAt: { $gte: since } })) return false;
  await notify({ recipientType: 'admin', title, body, type, data: { key, link: '/admin/settings/supplier-wallet' }, masterOnly: true });
  return true;
}

/** Scheduler: warns the team when a wallet is under the warning amount. Moves no money. */
export async function checkWallets() {
  const level = await lowBalanceLevel();
  let alerted = 0;
  for (const w of wallets()) {
    if (w.test) continue;
    const r = await walletBalance(w.login, w.trade, { fresh: true });
    if (r.error !== undefined) { console.error('[wallet] could not read the FlyShop wallet:', r.error); continue; }
    if (level > 0 && r.balance < level) {
      const label = w.products.join(' · ');
      const money = new Intl.NumberFormat('en-IN').format(r.balance);
      if (await alertTeam({ type: 'wallet_low', key: w.id, hours: 6, title: 'FlyShop wallet is low', body: `${label}: Rs ${money} left. Recharge on the FlyShop portal (My Partner).` })) alerted += 1;
      emitWalletLow({ wallet: label, balance: r.balance, threshold: level, id: w.id }); // WhatsApp + email; deduped per 6 hours
    }
  }
  return alerted;
}

/** A paid booking cannot be ticketed yet. `again` = it is still waiting at a later check. */
export async function alertBookingWaiting(booking, { needed, balance, again = false, error } = {}) {
  const what = booking.type === 'hotel' ? booking.snapshot?.propertyName : `${booking.trip?.from} → ${booking.trip?.to}`;
  const reason = error ? `The supplier refused it: ${error}` : 'The FlyShop wallet is too low. Recharge it on the FlyShop portal.';
  await alertTeam({
    type: 'supplier_wait', key: String(booking._id), hours: again ? REPEAT_HOURS : 0,
    title: `Paid booking waiting · ${booking.bookingCode}`,
    body: `${what}. ${reason} It is retried automatically.`,
  });
  if (!error) emitSupplierWait(booking, { needed, balance, again }); // WhatsApp + email say "wallet", so only for a wallet hold
}
