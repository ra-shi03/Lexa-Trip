import mongoose from 'mongoose';
import { seoMetaSchema, contentSchema, faqSchema, imageSchema, videoSchema, internalLinkSchema, workflowFields } from '../SeoMeta.js';

/** Tourist attraction of a destination → /blog/<city>/tourist-attractions/<slug>/ (editorial only, never bookable) */
const attractionSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, lowercase: true },
    state: { type: mongoose.Schema.Types.ObjectId, ref: 'State', required: true },
    city: { type: mongoose.Schema.Types.ObjectId, ref: 'City', required: true },
    kind: { type: String, default: '' }, // palace, lake, fort, temple …
    shortDescription: { type: String, maxlength: 400 },
    description: { type: String, default: '' }, // sanitised HTML
    // visitor information: only what has been checked, empty fields are not shown
    timings: String,
    entryFee: String,
    bestTime: String,
    howToReach: String,
    address: String,
    geo: { lat: Number, lng: Number },
    heroImage: imageSchema,
    gallery: [imageSchema],
    content: { type: contentSchema, default: () => ({}) },
    videos: [videoSchema],
    faqs: [faqSchema],
    seo: { type: seoMetaSchema, default: () => ({}) },
    internalLinks: [internalLinkSchema],
    ...workflowFields,
  },
  { timestamps: true },
);

attractionSchema.index({ city: 1, slug: 1 }, { unique: true });
attractionSchema.index({ city: 1, status: 1, name: 1 });
attractionSchema.index({ status: 1, updatedAt: -1 });
attractionSchema.index({ scheduledAt: 1 }, { partialFilterExpression: { scheduledAt: { $type: 'date' } } });

export default mongoose.model('SeoAttraction', attractionSchema);
