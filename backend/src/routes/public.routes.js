import * as stopReminders from '../controllers/public/reminders.controller.js';
import { signedDocument } from '../controllers/shared/documents.controller.js';
import { requireFeature } from '../middlewares/features.js';
import { Router } from 'express';
import * as translation from '../controllers/public/translate.controller.js';
import { aiLimiter, liveLimiter, guestSupportLimiter, translateLimiter } from '../middlewares/security.js';
import * as support from '../controllers/public/support.controller.js';
import { liveStream } from '../services/live.service.js';
import * as pub from '../controllers/public/public.controller.js';
import * as travel from '../controllers/public/travel.controller.js';
import * as ai from '../controllers/public/ai.controller.js';
import { optionalUser } from '../middlewares/auth.js';
import { validate } from '../middlewares/validate.js';

import { brandIcon, webManifest } from '../services/brand.service.js';

const r = Router();
// Dynamic PWA manifest + app icons from Admin → Business setup (logo mark); ?app=vendor|admin = the partner / admin app
r.get('/manifest', async (req, res) => { res.type('application/manifest+json').set('Cache-Control', 'public, max-age=300').send(JSON.stringify(await webManifest({ app: ['vendor', 'admin'].includes(req.query.app) ? req.query.app : undefined }))); });
r.get('/brand/icon/:size.png', async (req, res) => {
  const size = [48, 96, 144, 180, 192, 256, 512].includes(Number(req.params.size)) ? Number(req.params.size) : 192;
  res.type('image/png').set('Cache-Control', 'public, max-age=3600').send(await brandIcon(size));
});
r.get('/settings', pub.settings);
r.post('/translate', translateLimiter, validate(translation.schemas.translate), translation.translate); // the apps' language switch
r.get('/partner-terms', pub.partnerTerms);
r.get('/reminders/stop', stopReminders.page); // links in reminder emails; only the button changes anything
r.post('/reminders/stop', stopReminders.stop);
r.get('/documents/:documentId/:fileName', signedDocument); // signed, expiring links for the WhatsApp provider
r.get('/live', liveLimiter, liveStream); // SSE: admin changes → website/app re-fetch without a refresh
r.get('/home', pub.home);
r.get('/categories', pub.categories);
r.get('/amenities', pub.amenities);
r.get('/countries', pub.countries);
r.get('/states', pub.states);
r.get('/cities', pub.cities);
r.get('/suggest', pub.suggest);
r.get('/offers', pub.offers);
r.get('/pages', pub.footerPages);
r.get('/pages/:slug', pub.page);
r.get('/faqs', pub.faqs);
r.post('/support', requireFeature('supportTickets'), guestSupportLimiter, validate(support.schemas.request), support.createGuestTicket);

// Stays
r.get('/properties', requireFeature('hotels'), pub.search);
r.get('/properties/:idOrSlug', requireFeature('hotels'), pub.propertyDetail);
r.get('/properties/:id/rates', requireFeature('hotels'), pub.propertyRates);
r.get('/properties/:id/reviews', requireFeature('reviews'), pub.propertyReviews);
r.post('/quote', requireFeature('hotels'), optionalUser, pub.quote);
r.post('/coupons/validate', requireFeature('coupons'), optionalUser, pub.checkCoupon);

// Bus & flight (provider-backed)
r.get('/bus/search', requireFeature('buses'), travel.busSearch);
r.get('/bus/trips/:tripId/seats', requireFeature('buses'), travel.busSeats);
r.get('/flights/airports', requireFeature('flights'), pub.airports);
r.get('/flights/search', requireFeature('flights'), travel.flightSearch);
r.get('/flights/quote', requireFeature('flights'), travel.flightQuote);
r.get('/flights/extras', requireFeature('flights'), travel.flightExtras);

// Lexa AI
r.get('/ai/status', ai.status);
r.post('/ai/parse', requireFeature('aiSmartSearch'), aiLimiter, validate(ai.schemas.parse), ai.parse);
r.post('/ai/chat', requireFeature('aiAssistant'), aiLimiter, optionalUser, validate(ai.schemas.chat), ai.chat);
r.post('/ai/plan', requireFeature('aiTripPlanner'), aiLimiter, validate(ai.schemas.plan), ai.plan);
r.get('/ai/review-summary/:propertyId', requireFeature('aiReviewSummary'), aiLimiter, ai.reviewSummary);

export default r;
