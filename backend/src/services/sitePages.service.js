import { Page } from '../models/Catalog.js';
import { PAGES } from '../seed/sitePages.js';
import { ApiError } from '../utils/ApiError.js';
import { ok } from '../utils/response.js';
import { cleanHtml, stripHtml } from '../utils/sanitizeHtml.js';

/** The pages guests can read at /p/<slug>, each with its own editor under Admin → Pages & policies. */
export const SITE_PAGES = {
  about: { slug: 'about-us', title: 'About us' },
  terms: { slug: 'terms-and-conditions', title: 'Terms & conditions' },
  privacy: { slug: 'privacy-policy', title: 'Privacy policy' },
  refund: { slug: 'refund-policy', title: 'Refund policy' },
  cancellation: { slug: 'cancellation-policy', title: 'Cancellation policy' },
  contact: { slug: 'contact-us', title: 'Contact us' },
  support: { slug: 'support', title: 'Support' },
  // read inside the partner (vendor) app only, never in the website footer
  partnerTerms: { slug: 'partner-terms', title: 'Partner terms & conditions' },
  partnerPrivacy: { slug: 'partner-privacy', title: 'Partner privacy policy' },
  partnerSupport: { slug: 'partner-support', title: 'Partner support' },
};
/** Shown until the page is first saved, so the Support address works as soon as the site is deployed */
export const defaultPage = (slug) => (slug === 'support' || slug?.startsWith('partner-') ? { ...PAGES.find((p) => p.slug === slug), isActive: true } : null);
export const FEATURE_COLORS = ['primary', 'secondary', 'success', 'warning', 'danger']; // theme tokens only

const text = (value, max) => String(value || '').trim().slice(0, max);
const config = (key) => {
  if (!Object.hasOwn(SITE_PAGES, key)) throw ApiError.notFound('Page not found');
  return SITE_PAGES[key];
};

function cleanAbout(about = {}) {
  const logoUrl = text(about.logoUrl, 500);
  if (logoUrl && !/^(https?:\/\/|\/)/.test(logoUrl)) throw ApiError.badRequest('The logo must be an uploaded image or a web address');
  return {
    appName: text(about.appName, 60),
    version: text(about.version, 20),
    description: text(about.description, 2000),
    logoUrl,
    features: (Array.isArray(about.features) ? about.features : []).slice(0, 12).map((f) => ({
      icon: text(f?.icon, 40) || 'check',
      color: FEATURE_COLORS.includes(f?.color) ? f.color : 'primary',
      title: text(f?.title, 80),
      text: text(f?.text, 300),
    })).filter((f) => f.title),
  };
}

export const sitePages = {
  async get(req, res) {
    const { slug, title } = config(req.params.key);
    const page = await Page.findOne({ slug }).lean();
    ok(res, page || { slug, title, content: '', isActive: true, ...defaultPage(slug), isNew: true });
  },
  async save(req, res) {
    const { slug } = config(req.params.key);
    const isAbout = req.params.key === 'about';
    const title = text(req.body.title, 120);
    if (!title) throw ApiError.badRequest('Enter the page title');
    const data = { title, content: cleanHtml(req.body.content || ''), isActive: req.body.isActive !== false, ...(isAbout && { about: cleanAbout(req.body.about) }) };
    const empty = !stripHtml(data.content).trim() && !(isAbout && (data.about.description || data.about.features.length));
    if (data.isActive && empty) throw ApiError.badRequest('Write something before showing this page to customers');
    const page = await Page.findOneAndUpdate({ slug }, { $set: data, $setOnInsert: { slug, showInFooter: !slug.startsWith('partner-') } }, { new: true, upsert: true, runValidators: true });
    ok(res, page, undefined, 'Saved — live on the app and website');
  },
};
