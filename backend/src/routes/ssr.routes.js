import { Router } from 'express';
import * as ssr from '../controllers/ssr.controller.js';

/** Public, crawlable SEO pages + robots.txt + XML sitemaps (served by Express, not the SPA). */
const r = Router();

r.get('/robots.txt', ssr.robots);
r.get('/sitemap.xml', ssr.sitemapIndex);
r.get('/sitemaps/:file', ssr.sitemapFile);

r.use(['/hotels', '/blog'], ssr.seoRedirects);
r.get('/blog/', ssr.blogHome);
r.get('/blog/state/:state/', ssr.stateBlog);
r.get('/blog/state/:state/:slug/', ssr.stateArticle);
r.get('/blog/:city/', ssr.destination);
r.get('/blog/:city/tourist-attractions/', ssr.attractionList);
r.get('/blog/:city/tourist-attractions/:slug/', ssr.attractionPage);
r.get('/blog/:city/itineraries/:slug/', ssr.itineraryPage);
r.get('/blog/:city/guides/', ssr.guideList);
r.get('/blog/:city/guides/:slug/', ssr.cityArticle);
r.get('/blog/:city/:slug/', ssr.categoryOrHotel);
// whatever did not match may be an address from before destinations moved to /blog/<city>/
r.get('/blog/{*rest}', ssr.legacyBlog);

export default r;
