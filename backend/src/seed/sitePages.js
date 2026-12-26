/**
 * Starter text for Admin → Pages & policies and FAQs. DRAFT — it describes how the platform behaves, but the
 * legal pages must be reviewed (company name, address, jurisdiction, grievance officer …) before going live.
 *
 *   npm run seed:pages     fills only pages that are missing or still hold the original placeholder, and adds
 *                          missing FAQs. Anything edited in the admin panel is never overwritten.
 */
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { Page, Faq } from '../models/Catalog.js';

const EMAIL = 'support@lexatrip.com';
const h = (title) => `<h3>${title}</h3>`;
const p = (...lines) => lines.map((l) => `<p>${l}</p>`).join('');
const ul = (...items) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;

export const PAGES = [
  {
    slug: 'partner-terms',
    title: 'Partner terms & conditions',
    content: [
      p('These terms apply to hotels, villas, resorts, hostels and homestays (“partners”) who list on LexaTrip. By creating a partner account you agree to them.'),
      h('Your account'),
      p('Give accurate business, tax and bank details and keep them current. You are responsible for everything done through your account. Your account is reviewed by our team before you can take bookings.'),
      h('Listings and content'),
      p('Photos, descriptions, amenities and house rules must be true and belong to you. Changes to a live listing are reviewed by our team before they go live.'),
      h('Rates, availability and bookings'),
      p('Keep rates and availability up to date. A booking confirmed on LexaTrip must be honoured at the price shown. Requests that need your approval must be accepted or declined promptly.'),
      h('Commission and payouts'),
      p('LexaTrip charges the commission set in your partner agreement. Earnings are settled to your registered bank account on the payout schedule shown under <b>Earnings & payouts</b>. For pay-at-property stays, the commission owed is adjusted in your next payout.'),
      h('Cancellations and refunds'),
      p('Guest refunds follow the cancellation terms shown to the guest before payment. You may not charge a guest for a stay cancelled within those terms.'),
      h('Conduct'),
      ul('Treat guests fairly and provide the stay as listed.', 'Do not take a guest’s booking off the platform to avoid commission.', 'Do not post misleading offers or fake reviews.'),
      h('Suspension and closing your account'),
      p('We may suspend an account that breaks these terms. You can delete your account from <b>Account</b> in the app once your bookings and payouts are settled.'),
      h('Changes to these terms'),
      p(`We may update these terms; the published version applies. Questions: <a href="mailto:${EMAIL}">${EMAIL}</a>.`),
    ].join(''),
  },
  {
    slug: 'partner-privacy',
    title: 'Partner privacy policy',
    content: [
      p('This explains what LexaTrip collects from partners and how it is used.'),
      h('What we collect'),
      ul('Business details: name, address, contact person, phone and email.', 'Verification documents (KYC) and bank details for payouts.', 'Your listings, rates, availability and booking activity.', 'Device and usage information, and the push notification address of your phone.'),
      h('How we use it'),
      ul('To verify your business and run your listings.', 'To show your property to guests and pass them the booking details they need.', 'To pay you and to keep records for tax and audit.', 'To send booking alerts, payout updates and important notices.'),
      h('Who can see it'),
      p('Guests see your property details and the contact information needed for their stay. Our team sees your profile and documents. Your documents and bank details are kept private and are never shown to guests or other partners.'),
      h('Sharing'),
      p('We share data only with service providers who help us run the platform (payments, messaging, hosting), when the law requires it, or with your consent.'),
      h('Keeping your data'),
      p('We keep data while your account is active and as long as the law requires for bookings and payouts. When you delete your account, your profile, documents and listings are removed; booking and payout records are kept without your profile.'),
      h('Your choices'),
      p('You can edit your details in <b>Business profile</b>, turn push notifications on or off, and delete your account from <b>Account</b>.'),
      h('Contact'),
      p(`Privacy questions: <a href="mailto:${EMAIL}">${EMAIL}</a>.`),
    ].join(''),
  },
  {
    slug: 'partner-support',
    title: 'Partner support',
    content: [
      p('Questions about your listing, bookings or payouts? Reach the partner team using the contacts above.'),
      h('Bookings'),
      p('Keep your rates and availability up to date. A booking waiting for approval must be accepted or declined from <b>Bookings</b>.'),
      h('Payouts'),
      p('Your earnings and payout status are under <b>Earnings & payouts</b>. Mention the booking reference when you write to us.'),
      h('Changing your listing'),
      p('Edits to a live property are reviewed by our team before they go live. You will be notified when they are approved.'),
      h('Account'),
      p('Business and bank details can be edited from <b>Business profile</b>. To delete your account, open <b>Account</b> in the app.'),
    ].join(''),
  },
  {
    slug: 'support',
    title: 'Support',
    content: [
      p('Need help with a booking, payment or refund? We are here for you.'),
      h('Raise a support request'),
      p('Sign in to the app, open <b>Help & support</b> from your profile and mention your booking reference. Replies appear there.'),
      h('Cancel a booking'),
      p('Open <b>My trips</b>, choose the booking and select Cancel. The refund amount is shown before you confirm.'),
      h('Refunds'),
      p('Money goes back to the way you paid. For timings, see our <a href="/p/refund-policy">Refund policy</a>.'),
      h('Delete your account'),
      p('Open your profile in the app and choose <b>Delete account</b>.'),
    ].join(''),
  },
  {
    slug: 'about-us',
    title: 'About us',
    content: h('Our promise') + p('We want booking a trip to be clear from the first search to the last night: honest prices with taxes shown before you pay, and help when plans change.'),
    about: {
      appName: 'LexaTrip',
      version: '1.0.0',
      description: 'LexaTrip helps travellers across India book hotels, villas, resorts, homestays and hostels, along with bus and flight tickets, in one place.',
      logoUrl: '/lexatrip-mark.jpg',
      features: [
        { icon: 'hotel', color: 'primary', title: 'Stays for every trip', text: 'Hotels, villas, resorts, hostels and homestays listed by our property partners.' },
        { icon: 'wallet', color: 'success', title: 'Clear prices', text: 'See room price, taxes and any fee before you pay.' },
        { icon: 'sparkles', color: 'secondary', title: 'Lexa AI planner', text: 'Describe your trip in plain words and get ideas and matching stays.' },
        { icon: 'headphones', color: 'warning', title: 'Help on every booking', text: 'Raise a support request from your account and follow the replies there.' },
      ],
    },
  },
  {
    slug: 'terms-and-conditions',
    title: 'Terms & conditions',
    content: [
      p('These terms apply when you use the LexaTrip website or app. By creating an account or making a booking you agree to them.'),
      h('1. What we do'),
      p('LexaTrip is a booking platform. Stays are provided by independent property partners, and bus and flight travel by operators and airlines. The provider is responsible for delivering the service you book.'),
      h('2. Your account'),
      ul('You sign in with your mobile number and a one-time password. Keep your phone and OTP secure.', 'Give correct details. The lead guest or passenger must carry a valid photo ID.', 'You are responsible for bookings made from your account.'),
      h('3. Prices and payment'),
      ul('Prices are in Indian rupees. Taxes and any convenience fee are shown before you pay.', 'Rooms and seats are held for a limited time while you pay. If payment is not completed, the hold is released.', 'Payment is made online through our payment partner.'),
      h('4. Bookings'),
      ul('A booking is final once you receive a confirmation with a booking reference.', 'Some stays need the property to approve your request. If it is declined, the amount paid is refunded in full.', 'Check-in and check-out times and house rules are set by each property and shown on its page.'),
      h('5. Cancellations and refunds'),
      p('See our <a href="/p/cancellation-policy">Cancellation policy</a> and <a href="/p/refund-policy">Refund policy</a>.'),
      h('6. Fair use'),
      p('Do not misuse the platform, make false or fraudulent bookings, copy its content by automated means, or post reviews that are untrue, abusive or unlawful. We may remove content or suspend accounts that do.'),
      h('7. Reviews and AI suggestions'),
      p('Reviews are written by guests and checked before they appear. Lexa AI gives suggestions only; please confirm prices, timings and availability on the booking screen.'),
      h('8. Changes'),
      p('We may update these terms. The version on this page applies to bookings made while it is published.'),
      h('9. Contact'),
      p(`Questions about these terms: <a href="mailto:${EMAIL}">${EMAIL}</a>.`),
    ].join(''),
  },
  {
    slug: 'privacy-policy',
    title: 'Privacy policy',
    content: [
      p('This page explains what information LexaTrip collects, why, and the choices you have.'),
      h('Information we collect'),
      ul('Account details: name, mobile number, email and profile photo if you add one.', 'Booking details: guests, travel dates, saved travellers and special requests.', 'Payment records: amount, status and reference numbers. Card and bank details are entered with the payment partner.', 'What you send us: reviews, support requests and chats with Lexa AI.', 'Device information needed to run the service, and a notification token if you turn notifications on.', 'Property partners also give business, bank and identity documents for verification, and may share their location to fill in an address.'),
      h('How we use it'),
      ul('To make and manage your bookings and send confirmations.', 'To take payments, make refunds and prevent fraud.', 'To answer support requests and improve the service.', 'To verify property partners.', 'To meet legal and tax obligations.'),
      h('Who we share it with'),
      p('We share only what is needed with the property, bus operator or airline you book, and with service providers that run parts of the platform, such as payment, SMS and email, cloud storage, maps, notifications and AI services. We may disclose information when the law requires it. We do not sell your personal information.'),
      h('Booking messages and reminders'),
      p('We send updates about your bookings, such as confirmation, changes, refunds and check-in reminders, by WhatsApp and email.'),
      p('Only if you agree, we also send reminders and offers by WhatsApp or email, for example when you looked at a stay and did not book. For this we note which stays you view while signed in, and delete that note after a few days. You can say no, or turn it off at any time in your profile or with the stop link in the email. Booking messages continue.'),
      h('Cookies and device storage'),
      p('We use cookies and device storage to keep you signed in and remember your preferences.'),
      h('Keeping and protecting data'),
      p('We keep information for as long as your account is active or as the law requires, including booking and tax records. Access is restricted and identity documents are stored privately. No system is completely secure.'),
      h('Your choices'),
      ul('View and edit your profile and saved travellers in your account.', 'Turn notifications off at any time.', 'Delete your account from your profile in the app. Some records must still be kept by law.', `Ask us about your data at <a href="mailto:${EMAIL}">${EMAIL}</a>.`),
    ].join(''),
  },
  {
    slug: 'refund-policy',
    title: 'Refund policy',
    content: [
      p('How much is refunded depends on when you cancel and on the terms shown before you paid. The exact refund is always shown to you before you confirm a cancellation.'),
      h('When you get a refund'),
      ul('You cancel a booking and the cancellation terms return all or part of your payment.', 'A property declines your booking request.', 'Money was taken but the booking could not be confirmed.'),
      h('How much'),
      ul('Stays: the amount paid less the cancellation charge for the time you cancel (see our <a href="/p/cancellation-policy">Cancellation policy</a>).', 'Non-refundable bookings: the room charge is not returned.', 'Bus and flight tickets, and stays booked through our travel partners: the fare less the operator’s, airline’s or partner’s cancellation charge. Some fares cannot be refunded.'),
      h('How and when'),
      p('Refunds go back to the payment method you used. We send them as soon as the cancellation is confirmed, and they usually appear within 5–7 working days, depending on your bank or card issuer. For a bus or flight, a refund can take longer when the airline or operator has not yet confirmed its charge. We will tell you when it is sent.'),
      h('Something wrong?'),
      p(`If a refund has not arrived, raise a support request from your account or write to <a href="mailto:${EMAIL}">${EMAIL}</a> with your booking reference.`),
    ].join(''),
  },
  {
    slug: 'cancellation-policy',
    title: 'Cancellation policy',
    content: [
      p('You can cancel from the app or website at any time before check-in or travel. The charge, if any, depends on how close to the stay or journey you cancel. It is shown to you, together with your refund, before you confirm.'),
      h('How to cancel'),
      ul('Open <b>My trips</b> and choose the booking.', 'Select <b>Cancel</b> and read the charge and refund amount shown.', 'Confirm, giving a reason. Our team is notified straight away and your refund is started.'),
      p('A stay cannot be cancelled here after check-in.'),
      h('Hotels and other stays'),
      ul('<b>Free cancellation:</b> cancel soon after booking, or well before check-in, and no charge is made. How long the free window lasts is shown on the booking page.', '<b>Cancelling closer to check-in:</b> a charge applies. The closer you cancel to check-in, the higher it is. It is a percentage of what you paid, in steps by the hours left before check-in, and the exact step that applies to you is shown before you confirm.', '<b>After the check-in time or a no-show:</b> the full amount may be charged.', '<b>Non-refundable rates:</b> the room charge is not returned.'),
      p('Some properties follow their own policy, shown on the property page. The terms on the booking page when you paid are the ones that apply.'),
      h('Buses, flights and partner stays'),
      p('The operator’s, airline’s or partner’s own rules and charges apply, and the amount is shown before you confirm. Airlines sometimes confirm their charge a little later: your refund follows once they do.'),
      h('If a property declines or cancels'),
      p('If your booking request is declined, or the property cancels, you receive a full refund. If something goes wrong with a confirmed booking, contact us and we will help.'),
      p('For when the money reaches you, see our <a href="/p/refund-policy">Refund policy</a>.'),
    ].join(''),
  },
  {
    slug: 'contact-us',
    title: 'Contact us',
    content: [
      p('We are happy to help with bookings, payments, refunds and partner enquiries.'),
      h('Email'),
      p(`<a href="mailto:${EMAIL}">${EMAIL}</a> — we usually respond within 24 hours.`),
      h('About a booking'),
      p('Sign in, open <b>Help & support</b> from your account and mention your booking reference. Replies appear there.'),
      h('List your property'),
      p('Hotel, villa and homestay owners can register on the <a href="/vendor/register">partner panel</a>.'),
    ].join(''),
  },
];

export const FAQS = [
  ['booking', 'How do I know my booking is confirmed?', 'You will see a confirmation screen with your booking ID, and receive an email and in-app notification with your voucher.'],
  ['booking', 'Can I book for someone else?', 'Yes. Enter the guest’s name and contact details as the primary guest during checkout.'],
  ['booking', 'Why does my booking say “awaiting approval”?', 'Some properties confirm each request themselves. You will be notified when they accept it; if they decline, you are refunded in full.'],
  ['payment', 'Which payment methods are accepted?', 'Cards, UPI, net banking and wallets, depending on the payment gateway configured.'],
  ['payment', 'Can I pay at the hotel?', 'Not at present. Bookings are paid online when you make them.'],
  ['cancellation', 'How do I cancel a booking?', 'Open My trips, choose the booking and select Cancel. The refund amount is shown before you confirm.'],
  ['cancellation', 'How do refunds work?', 'Refunds follow the property’s cancellation policy shown before payment and are credited to the original payment method in 5–7 working days.'],
  ['bus', 'Do I need to print my bus ticket?', 'Most operators accept the m-ticket shown in the app along with a valid photo ID.'],
  ['flight', 'When will I get my PNR?', 'Your PNR is shown immediately after the airline confirms the ticket.'],
  ['general', 'How do I sign in?', 'Enter your mobile number and the one-time password we send you. There is no password to remember.'],
  ['general', 'How do I list my property?', 'Register on the partner panel, complete your business profile and submit it. Once approved you can add your property.'],
  ['general', 'How do I delete my account?', 'Open your profile in the app and choose Delete account.'],
];

// text written by the first seed — safe to replace; anything else was typed by a person
const isPlaceholder = (page) => !page.about?.description && (
  !page.content?.trim()
  || page.content.includes('This is placeholder text for the')
  || page.content.startsWith('<p>LexaTrip helps travellers book hotels, villas, resorts, buses and flights across India.')
  || page.content === `<p>Email: ${EMAIL}</p><p>We usually respond within 24 hours.</p>`
);

export async function seedSitePages(log = () => {}) {
  for (const data of PAGES) {
    const current = await Page.findOne({ slug: data.slug }).lean();
    if (current && !isPlaceholder(current)) { log(`kept     ${data.slug} (already edited)`); continue; }
    await Page.findOneAndUpdate({ slug: data.slug }, { $set: { ...data, isActive: true }, $setOnInsert: { showInFooter: !data.slug.startsWith('partner-') } }, { upsert: true, runValidators: true });
    log(`${current ? 'filled ' : 'created'}  ${data.slug}`);
  }
  let added = 0;
  const order = {};
  for (const [category, question, answer] of FAQS) {
    order[category] = (order[category] || 0) + 1;
    if (await Faq.exists({ question })) continue;
    await Faq.create({ category, question, answer, sortOrder: order[category] });
    added += 1;
  }
  log(`FAQs added: ${added}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { connectDB } = await import('../config/db.js');
  await connectDB();
  await seedSitePages(console.log);
  await mongoose.disconnect();
}
