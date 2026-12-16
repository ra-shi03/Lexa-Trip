import crypto from 'node:crypto';
import { env } from '../../../config/env.js';
import { ApiError } from '../../../utils/ApiError.js';
import { seeded, encodeId, decodeId } from '../seeded.js';
import { flyshop } from './flyshop.js';

/** Major Indian airports for autocomplete (extend or replace with the provider's airport API) */
export const AIRPORTS = [
  ['DEL', 'New Delhi', 'Indira Gandhi International'], ['BOM', 'Mumbai', 'Chhatrapati Shivaji Maharaj International'],
  ['BLR', 'Bengaluru', 'Kempegowda International'], ['MAA', 'Chennai', 'Chennai International'],
  ['HYD', 'Hyderabad', 'Rajiv Gandhi International'], ['CCU', 'Kolkata', 'Netaji Subhas Chandra Bose International'],
  ['GOI', 'Goa (Dabolim)', 'Dabolim'], ['GOX', 'Goa (Mopa)', 'Manohar International'],
  ['JAI', 'Jaipur', 'Jaipur International'], ['UDR', 'Udaipur', 'Maharana Pratap'], ['JDH', 'Jodhpur', 'Jodhpur'],
  ['AMD', 'Ahmedabad', 'Sardar Vallabhbhai Patel International'], ['PNQ', 'Pune', 'Pune'], ['COK', 'Kochi', 'Cochin International'],
  ['TRV', 'Thiruvananthapuram', 'Trivandrum International'], ['IXC', 'Chandigarh', 'Chandigarh'], ['KUU', 'Kullu–Manali', 'Bhuntar'],
  ['SXR', 'Srinagar', 'Sheikh ul-Alam International'], ['IXB', 'Bagdogra', 'Bagdogra'], ['VNS', 'Varanasi', 'Lal Bahadur Shastri International'],
  ['LKO', 'Lucknow', 'Chaudhary Charan Singh International'], ['IXZ', 'Port Blair', 'Veer Savarkar International'],
  ['NAG', 'Nagpur', 'Dr. Babasaheb Ambedkar International'], ['IDR', 'Indore', 'Devi Ahilya Bai Holkar'], ['BHO', 'Bhopal', 'Raja Bhoj'],
  ['PAT', 'Patna', 'Jay Prakash Narayan International'], ['IXR', 'Ranchi', 'Birsa Munda'], ['BBI', 'Bhubaneswar', 'Biju Patnaik International'],
  ['RPR', 'Raipur', 'Swami Vivekananda'], ['VTZ', 'Visakhapatnam', 'Visakhapatnam'], ['VGA', 'Vijayawada', 'Vijayawada'],
  ['TIR', 'Tirupati', 'Tirupati'], ['CJB', 'Coimbatore', 'Coimbatore International'], ['IXM', 'Madurai', 'Madurai'],
  ['IXE', 'Mangaluru', 'Mangalore International'], ['CCJ', 'Kozhikode', 'Calicut International'], ['MYQ', 'Mysuru', 'Mysore'],
  ['HBX', 'Hubballi', 'Hubli'], ['IXG', 'Belagavi', 'Belgaum'], ['ATQ', 'Amritsar', 'Sri Guru Ram Dass Jee International'],
  ['DED', 'Dehradun', 'Jolly Grant'], ['IXL', 'Leh', 'Kushok Bakula Rimpochee'], ['IXJ', 'Jammu', 'Jammu'],
  ['GAU', 'Guwahati', 'Lokpriya Gopinath Bordoloi International'], ['IXA', 'Agartala', 'Maharaja Bir Bikram'], ['IMF', 'Imphal', 'Imphal International'],
  ['DIB', 'Dibrugarh', 'Dibrugarh'], ['STV', 'Surat', 'Surat'], ['BDQ', 'Vadodara', 'Vadodara'], ['RAJ', 'Rajkot', 'Rajkot'],
  ['IXU', 'Chhatrapati Sambhajinagar', 'Aurangabad'], ['SAG', 'Shirdi', 'Shirdi'], ['JLR', 'Jabalpur', 'Jabalpur'],
  ['GOP', 'Gorakhpur', 'Gorakhpur'], ['IXD', 'Prayagraj', 'Prayagraj'], ['AYJ', 'Ayodhya', 'Maryada Purushottam Shri Ram International'],
  ['GAY', 'Gaya', 'Gaya International'], ['NMI', 'Navi Mumbai', 'Navi Mumbai International'],
].map(([code, city, name]) => ({ code, city, name }));

const AIRLINES = [
  { code: '6E', name: 'IndiGo' }, { code: 'AI', name: 'Air India' }, { code: 'IX', name: 'Air India Express' },
  { code: 'QP', name: 'Akasa Air' }, { code: 'SG', name: 'SpiceJet' },
];

/**
 * Flight provider adapter (subject to API approval — e.g. TBO Air, Amadeus, Tripjack).
 * Contract:
 *   search({ from, to, date, adults, children, infants, cabin }) → Flight[]
 *   fareQuote(flightId, fareCode, pax, { returnId, returnCode }) → { flight, fare, ret?: { flight, fare } }
 *   extras(quote, pax)?                                            → groups of { id, kind: baggage | meal | seat, flight, route,
 *       options | rows: [{ id, name, price, paxTypes, available?, key? }] }; chosen ones reach hold({ extras })
 *   book({ flightId, fareCode, passengers })                      → { pnr, ticketNo, providerRef }
 *   cancel({ pnr, total, departure })                              → { refundAmount, cancellationCharge, pending? }
 * A round trip is one booking: the onward fare plus the return fare (`ret`). A supplier whose two directions must
 * come from one search has searchRound() → { outbound, inbound, combos }; `combos` are special return fares, one
 * flight with both directions (`flight.return`) at one price.
 * A supplier paid from a wallet also has hold() (before payment) and book({ providerRef, trail, save }) after it, and
 * fareQuote returns `required` (passenger details per type) and `gst`. `sandbox` marks test data.
 */
function buildFlight(from, to, date, idx, pax, cabin) {
  const r = seeded(`${from}|${to}|${date}|${idx}|${cabin}`);
  const al = AIRLINES[Math.floor(r() * AIRLINES.length)];
  const stops = r() > 0.75 ? 1 : 0;
  const dep = new Date(`${date}T00:00:00+05:30`);
  dep.setMinutes(dep.getMinutes() + 5 * 60 + Math.floor(r() * 17 * 60));
  const dur = 70 + Math.floor(r() * 120) + stops * 95;
  const arr = new Date(dep.getTime() + dur * 60000);
  const base = Math.round((cabin === 'business' ? 14000 : 3200) + r() * (cabin === 'business' ? 16000 : 6500));
  const fares = [
    { code: 'SAVER', name: 'Saver', perPax: base, cabinBaggage: '7 kg', checkInBaggage: '15 kg', refundable: false, changeFee: 3000, cancellationFee: 'Non-refundable (taxes refunded)' },
    { code: 'FLEXI', name: 'Flexi', perPax: Math.round(base * 1.18), cabinBaggage: '7 kg', checkInBaggage: '15 kg', refundable: true, changeFee: 0, cancellationFee: '₹1,500 per passenger' },
    { code: 'PLUS', name: 'Super / Plus', perPax: Math.round(base * 1.32), cabinBaggage: '7 kg', checkInBaggage: '25 kg', refundable: true, changeFee: 0, cancellationFee: 'Free up to 72h' },
  ];
  const count = pax.adults + pax.children;
  const flightNo = `${al.code} ${100 + Math.floor(r() * 899)}`;
  return {
    id: encodeId({ p: 'mock', from, to, date, idx, cabin }),
    airline: al.name,
    airlineCode: al.code,
    flightNo,
    from,
    to,
    departure: dep.toISOString(),
    arrival: arr.toISOString(),
    durationMin: dur,
    stops,
    stopover: stops ? 'via ' + ['BOM', 'DEL', 'BLR', 'HYD'][Math.floor(r() * 4)] : null,
    cabin,
    seatsLeft: 2 + Math.floor(r() * 9),
    fares: fares.map((f) => ({ ...f, total: f.perPax * count + Math.round(pax.infants * 1500) })),
  };
}

const mock = {
  name: 'mock',
  sandbox: true,
  async search({ from, to, date, adults = 1, children = 0, infants = 0, cabin = 'economy' }) {
    if (from === to) throw ApiError.badRequest('Origin and destination must be different');
    const pax = { adults: +adults, children: +children, infants: +infants };
    const count = 8 + Math.floor(seeded(`${from}${to}${date}`)() * 6);
    return Array.from({ length: count }, (_, i) => buildFlight(from, to, date, i, pax, cabin));
  },
  async fareQuote(flightId, fareCode, pax, { returnId, returnCode } = {}) {
    const one = (id, code) => {
      const f = decodeId(id);
      if (f?.p !== 'mock') throw ApiError.badRequest('Invalid flight');
      const flight = buildFlight(f.from, f.to, f.date, f.idx, pax, f.cabin);
      const fare = flight.fares.find((x) => x.code === code);
      if (!fare) throw ApiError.badRequest('Selected fare is no longer available');
      return { flight, fare };
    };
    const out = one(flightId, fareCode);
    if (!returnId) return out;
    const ret = one(returnId, returnCode);
    if (ret.flight.from !== out.flight.to || ret.flight.to !== out.flight.from || ret.flight.departure < out.flight.arrival) throw ApiError.badRequest('The return flight must leave after the onward flight lands');
    return { ...out, ret };
  },
  async extras({ flight, ret }) {
    const item = (name, price) => ({ id: name, name, price, paxTypes: [0, 1] });
    return [flight, ret?.flight].filter(Boolean).flatMap((f, i) => {
      const route = `${f.from} → ${f.to}`;
      const rows = Array.from({ length: 8 }, (_, r) => [...'ABCDEF'].map((c) => ({
        ...item(`${r + 1}${c}`, r < 2 ? 600 : 'CD'.includes(c) ? 150 : 300), available: (r * 7 + c.charCodeAt(0)) % 5 > 0, ...(c === 'C' && { aisle: true }),
      })));
      return [
        { id: `baggage:${i}`, kind: 'baggage', flight: i, route, options: [item('Upto 5 Kgs', 2625), item('Upto 10 Kgs', 5250)] },
        { id: `meal:${i}`, kind: 'meal', flight: i, route, options: [item('Veg Meal', 400), item('Chicken Sandwich', 500)] },
        { id: `seat:${i}`, kind: 'seat', flight: i, route, rows },
      ];
    });
  },
  async book() {
    return { pnr: crypto.randomBytes(3).toString('hex').toUpperCase(), ticketNo: `098${Date.now().toString().slice(-10)}`, providerRef: crypto.randomUUID() };
  },
  async cancel({ total, refundable, departure }) {
    const hours = (new Date(departure) - Date.now()) / 3600000;
    if (hours <= 2) return { refundAmount: 0, cancellationCharge: total };
    const charge = refundable ? Math.min(total, 1500) : Math.round(total * 0.85);
    return { refundAmount: total - charge, cancellationCharge: charge };
  },
};

const PROVIDERS = { mock, flyshop };
export const flightProvider = () => PROVIDERS[env.flightProvider] || mock;
/** The provider that sold a booking, which may no longer be the one in use */
export const flightProviderNamed = (name) => PROVIDERS[name] || mock;
