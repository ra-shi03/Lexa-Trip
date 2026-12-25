import { documentHandlers } from '../controllers/shared/documents.controller.js';
import { Router } from 'express';
import { pushHandlers } from '../services/push.service.js';
import { validateObjectIdParams } from '../middlewares/security.js';
import * as v from '../controllers/vendor/vendor.controller.js';
import { propertyManager } from '../controllers/shared/propertyManager.js';
import { requireVendor, requireApprovedVendor, requireDocumentSlot } from '../middlewares/auth.js';
import { imageUpload, documentUpload } from '../middlewares/upload.js';
import * as places from '../controllers/vendor/places.controller.js';
import { uploadLimiter, placesLimiter, loginLimiter, pushTestLimiter } from '../middlewares/security.js';

const r = Router();
validateObjectIdParams(r);
const docs = documentHandlers('vendor');
const pm = propertyManager('vendor');
r.use(requireVendor);

// Account — the only routes open before approval, so the vendor can complete onboarding
// an approved vendor may edit business and bank details (the admin is told); documents stay locked (see updateProfile)
r.put('/profile', v.updateProfile);
r.put('/bank', v.updateBank);
// checked before the upload, so a refused request never stores anything
r.post('/documents', requireDocumentSlot, uploadLimiter, documentUpload.single('file'), v.uploadDocument);
r.get('/documents/:docId/file', v.documentFile);
r.post('/profile/submit', v.submitProfile);
// Address lookups for the profile form (paid Google API → rate limited)
r.get('/places/cities', placesLimiter, places.cities);
r.get('/places/city', placesLimiter, places.city);
r.get('/places/pincodes', placesLimiter, places.pincodes);
r.post('/places/reverse', placesLimiter, places.reverse);
// Devices that receive push notifications
const push = pushHandlers('vendor', (req) => req.vendor);
r.post('/push-token', push.register);
r.delete('/push-token', push.remove);
r.get('/push-token', push.list);
r.post('/push-token/test', pushTestLimiter, push.test);
r.get('/notifications', v.notifications);
r.post('/notifications/read', v.markRead);
// Delete account — any status (a vendor who never got approved can leave too); password-checked, so rate limited like sign-in
r.get('/account/deletion', v.deletionCheck);
r.delete('/account', loginLimiter, v.deleteAccount);

// Everything below needs an approved account
r.use(requireApprovedVendor);
r.get('/dashboard', v.dashboard);

// Properties
r.get('/options', pm.options);
r.get('/requests', pm.requests);
r.post('/requests', pm.createRequest);
r.get('/properties', pm.list);
r.post('/properties', pm.create);
r.post('/uploads/images', uploadLimiter, imageUpload.array('images', 20), pm.uploadImages);
r.get('/properties/:id', pm.get);
r.put('/properties/:id', pm.update);
r.delete('/properties/:id', pm.remove);
r.post('/properties/:id/submit', pm.submit);
r.delete('/properties/:id/changes', pm.discardChanges);
r.get('/properties/:id/rooms', pm.rooms);
r.post('/properties/:id/rooms', pm.createRoom);
r.put('/properties/:id/rooms/:roomId', pm.updateRoom);
r.delete('/properties/:id/rooms/:roomId', pm.removeRoom);
r.get('/properties/:id/pricing-rules', pm.pricingRules);
r.post('/properties/:id/pricing-rules', pm.createPricingRule);
r.put('/properties/:id/pricing-rules/:ruleId', pm.updatePricingRule);
r.delete('/properties/:id/pricing-rules/:ruleId', pm.removePricingRule);

// Live operations
r.get('/properties/:id/inventory', pm.inventory);
r.put('/properties/:id/inventory', pm.updateInventory);
r.post('/properties/:id/inventory/clone', pm.cloneInventory);
r.get('/properties/:id/inventory/export', pm.exportInventory);
r.patch('/properties/:id/rooms/:roomId/rate-plans/:planCode', pm.updateRatePlan);
r.get('/properties/:id/channel-manager', pm.channel);
r.put('/properties/:id/channel-manager', pm.updateChannel);
r.post('/properties/:id/channel-manager/test', pm.testChannel);
r.post('/properties/:id/channel-manager/sync', pm.syncChannel);
r.get('/deals', pm.deals);
r.post('/deals', pm.createDeal);
r.put('/deals/:dealId', pm.updateDeal);
r.delete('/deals/:dealId', pm.removeDeal);
r.get('/bookings', pm.bookings);
r.get('/bookings/:bookingId', pm.booking);
r.get('/bookings/:bookingId/documents/:kind', docs.download);
r.get('/bookings/:bookingId/documents/:kind/versions', docs.versions);
r.post('/bookings/:bookingId/action', pm.bookingAction);
r.get('/earnings', v.earnings);
r.post('/payouts/request', v.requestPayout);
r.get('/reports', pm.reports);

export default r;
