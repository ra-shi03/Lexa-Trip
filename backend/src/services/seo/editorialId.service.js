import mongoose from 'mongoose';
import SeoHotel from '../../models/seo/SeoHotel.js';
import { City } from '../../models/Location.js';

/**
 * Editorial hotel IDs, e.g. LEXA-UDR-H0001: their own numbering, never a vendor hotel's ID.
 * Once given, an ID stays with the page, also if the hotel moves to another city.
 */
const counter = () => mongoose.connection.collection('editorialcounters');

const cityCode = (city) => (city?.editorialCode || String(city?.slug || '').replace(/[^a-z]/g, '').slice(0, 3) || 'GEN').toUpperCase();

export async function nextEditorialId(cityId) {
  const code = cityCode(await City.findById(cityId).select('slug editorialCode').lean());
  const row = await counter().findOneAndUpdate({ _id: `hotel-${code}` }, { $inc: { n: 1 } }, { upsert: true, returnDocument: 'after' });
  return `LEXA-${code}-H${String(row.n).padStart(4, '0')}`;
}

/** Pages saved before IDs existed get one the first time the admin looks at the list */
export async function ensureEditorialIds() {
  const missing = await SeoHotel.find({ editorialId: null }).select('city').sort({ createdAt: 1 }).lean();
  for (const h of missing) {
    const id = await nextEditorialId(h.city);
    await SeoHotel.updateOne({ _id: h._id, editorialId: null }, { editorialId: id }, { timestamps: false });
  }
}
