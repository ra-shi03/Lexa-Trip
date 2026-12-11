import mongoose from 'mongoose';
import { removeStoredFile } from '../storage.service.js';
import { removePrivateFile } from '../privateStorage.service.js';
import { Media } from '../../models/Misc.js';

// places a library image can be shown (revisions and logs are history, not live use)
const MODELS = ['SeoHotel', 'Itinerary', 'SeoArticle', 'SeoAttraction', 'HotelCategory', 'State', 'City', 'Property', 'RoomType', 'Banner', 'Category', 'Page', 'Setting'];

/** Names of the pages / records still showing this address (scans them; deleting an image is rare) */
export async function imageUsedBy(url, limit = 3) {
  const found = [];
  for (const name of MODELS) {
    if (!mongoose.models[name]) continue;
    for await (const doc of mongoose.models[name].find().lean().cursor()) {
      if (JSON.stringify(doc).includes(url)) {
        found.push(doc.name || doc.title || (name === 'Setting' ? 'Settings' : name));
        if (found.length >= limit) return found;
      }
    }
  }
  return found;
}

/** Removes a library entry and its file — unless something live still shows the picture */
export async function deleteLibraryImage(id) {
  const item = await Media.findById(id).select('+originalKey');
  if (!item) return { missing: true };
  const usedBy = await imageUsedBy(item.url);
  if (usedBy.length) return { usedBy };
  await item.deleteOne();
  if (!(await Media.exists({ url: item.url }))) {
    await removeStoredFile(item.url);
    for (const url of item.variants) await removeStoredFile(url);
    if (item.originalKey) await removePrivateFile(item.originalKey);
  }
  return {};
}
