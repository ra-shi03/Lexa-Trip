import { requireFeature, notInMaintenance } from '../middlewares/features.js';
import { Router } from 'express';
import { pushHandlers } from '../services/push.service.js';
import { validateObjectIdParams, uploadLimiter, placesLimiter, pushTestLimiter } from '../middlewares/security.js';
import * as acc from '../controllers/user/account.controller.js';
import * as bk from '../controllers/user/booking.controller.js';
import * as pay from '../controllers/user/payment.controller.js';
import { requireUser } from '../middlewares/auth.js';
import { hideRevenue } from '../middlewares/permission.js';
import { documentHandlers } from '../controllers/shared/documents.controller.js';
import { reverseCity } from '../controllers/user/location.controller.js';
import { validate } from '../middlewares/validate.js';
import { avatarUpload } from '../middlewares/upload.js';

const r = Router();
validateObjectIdParams(r);
r.use(requireUser);
r.use(hideRevenue);

// Switched-off features (Admin → App features) refuse every call under their path
r.use('/travellers', requireFeature('savedTravellers'));
r.use('/wishlist', requireFeature('wishlist'));
r.use('/support', requireFeature('supportTickets'));

// Profile
r.delete('/account', acc.deleteAccount);
r.put('/profile', validate(acc.schemas.profile), acc.updateProfile);
r.post('/profile/avatar', uploadLimiter, avatarUpload.single('avatar'), acc.uploadAvatar);
r.put('/consent', validate(acc.schemas.consent), acc.updateConsent);
r.post('/visits', validate(acc.schemas.visit), acc.visit);
r.get('/travellers', acc.listTravellers);
r.post('/travellers', validate(acc.schemas.traveller), acc.addTraveller);
r.put('/travellers/:id', validate(acc.schemas.traveller), acc.updateTraveller);
r.delete('/travellers/:id', acc.removeTraveller);
r.get('/wishlist', acc.wishlist);
r.post('/wishlist/:propertyId', acc.toggleWishlist);
// Devices that receive push notifications
const push = pushHandlers('user', (req) => req.user);
// Home header: the guest's current city from device coordinates (Google key stays on the server)
r.post('/location', placesLimiter, reverseCity);
r.post('/push-token', push.register);
r.delete('/push-token', push.remove);
r.get('/push-token', push.list);
r.post('/push-token/test', pushTestLimiter, push.test);
r.get('/notifications', acc.notifications);
r.post('/notifications/read', acc.markNotificationsRead);
r.post('/reviews', requireFeature('reviews'), validate(acc.schemas.review), acc.createReview);
r.get('/support', acc.tickets);
r.post('/support', validate(acc.schemas.ticket), acc.createTicket);
r.post('/support/:id/reply', acc.replyTicket);

// Bookings
r.post('/bookings/hotel', notInMaintenance, requireFeature('hotels'), validate(bk.schemas.hotel), bk.createHotel);
r.post('/bookings/bus', notInMaintenance, requireFeature('buses'), validate(bk.schemas.bus), bk.createBus);
r.post('/bookings/flight', notInMaintenance, requireFeature('flights'), validate(bk.schemas.flight), bk.createFlight);
r.get('/bookings', bk.myBookings);
r.get('/bookings/:id', bk.bookingDetail);
r.get('/bookings/:id/documents/:kind', documentHandlers('user').download);
r.get('/bookings/:id/cancellation-preview', bk.cancellationPreview);
r.patch('/bookings/:id/offer', notInMaintenance, validate(bk.schemas.changeOffer), bk.changeOffer);
r.post('/bookings/:id/cancel', validate(bk.schemas.cancel), bk.cancel);

// Payments
r.post('/payments/order', notInMaintenance, pay.createOrder);
r.post('/payments/at-property', notInMaintenance, requireFeature('cashPayment'), pay.atProperty);
r.post('/payments/verify', pay.verify);
r.post('/payments/confirm', pay.confirm);
r.post('/payments/mock', pay.mockPay);
r.get('/payments/status/:bookingId', pay.status);

export default r;
