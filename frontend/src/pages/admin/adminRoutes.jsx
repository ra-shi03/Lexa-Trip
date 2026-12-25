import { lazy } from 'react';
import { Navigate } from 'react-router';

/*
 * Every admin screen and its route, used by BOTH the desktop admin panel (App.jsx) and the admin phone app
 * (src/admin-app/AdminAppRouter.jsx), so a new admin screen is added here once. Each screen is its own lazy chunk.
 * The menu that links to these lives in ./adminNav.js.
 */
const mod = (loader, name) => lazy(() => loader().then((m) => ({ default: name ? m[name] : m.default })));
const shell = () => import('./AdminShell');
export const AdminLogin = mod(shell, 'AdminLogin');
export const AdminShell = mod(shell, 'AdminShell');
const AdminDashboard = mod(() => import('./Dashboard'));
const people = () => import('./People');
const ops = () => import('./Operations');
const res = () => import('./Resources');
const settings = () => import('./settings/Settings');
const imageSettings = () => import('./settings/ImageSettings');
const seoHome = () => import('./seo/SeoHome');
const seoEd = () => import('./seo/Editors');
const seoTools = () => import('./seo/SeoTools');
const seoReports = () => import('./seo/SeoReports');
const seoTelegram = () => import('./seo/SeoTelegram');
const popularDest = () => import('./PopularDestinations');
const propertyOptions = () => import('./PropertyOptions');
const sitePage = () => import('./SitePages');
const reconciliation = () => import('./finance/Reconciliation');
const broadcast = () => import('./Broadcast');
const apiMarkupPage = () => import('./settings/ApiMarkup');
const messagingPage = () => import('./settings/Messaging');
const toggles = () => import('./ToggleManagement');
const handpicked = () => import('./HandpickedStays');
const myAccount = () => import('./MyAccount');

const A = {
  MyAccount: mod(myAccount),
  Users: mod(people, 'UsersPage'), Vendors: mod(people, 'VendorsPage'), VendorDetail: mod(people, 'VendorDetailPage'), Properties: mod(people, 'PropertiesPage'), Subadmins: mod(people, 'SubadminsPage'), Audit: mod(people, 'AuditPage'),
  Bookings: mod(ops, 'AdminBookings'), Inventory: mod(ops, 'AdminInventory'), Deals: mod(ops, 'AdminDeals'), PropertyEdit: mod(ops, 'AdminPropertyEdit'), Reviews: mod(ops, 'ReviewsPage'), Support: mod(ops, 'SupportPage'), AiLogs: mod(ops, 'AiConversationsPage'),
  Transactions: mod(ops, 'TransactionsPage'), Refunds: mod(ops, 'RefundsPage'), Payouts: mod(ops, 'PayoutsPage'), Reports: mod(ops, 'AdminReports'),
  Categories: mod(res, 'Categories'), SitePage: mod(sitePage, 'SitePageEditor'), Reconciliation: mod(reconciliation, 'PaymentReconciliation'), Broadcast: mod(broadcast, 'BroadcastNotification'), Amenities: mod(propertyOptions, 'Amenities'), RoomFeatures: mod(propertyOptions, 'RoomFeatures'), HouseRules: mod(propertyOptions, 'HouseRules'), SearchTags: mod(propertyOptions, 'SearchTags'), Coupons: mod(res, 'Coupons'), Banners: mod(res, 'Banners'), Faqs: mod(res, 'Faqs'), Commission: mod(res, 'CommissionRules'),
  Appearance: mod(settings, 'AppearanceSettings'), HomeContent: mod(settings, 'HomeContentSettings'), WebsiteContent: mod(settings, 'WebsiteContentSettings'), MobileApp: mod(settings, 'MobileAppSettings'), Region: mod(settings, 'RegionSettings'), ImageStorage: mod(imageSettings, 'ImageSettings'), Messaging: mod(messagingPage, 'MessagingSettings'), ApiMarkup: mod(apiMarkupPage, 'ApiMarkupSettings'), Env: mod(() => import('./settings/EnvSettings'), 'EnvSettings'), Ai: mod(() => import('./settings/AiSettings'), 'AiSettings'), CancelCharges: mod(() => import('./settings/CancellationCharges'), 'CancellationChargeSettings'), SupplierWallet: mod(() => import('./settings/SupplierWallet'), 'SupplierWalletPage'), PayGateways: mod(() => import('./settings/PaymentGateways'), 'PaymentGatewaySettings'), LoginPage: mod(settings, 'LoginPageSettings'), Toggles: mod(toggles, 'ToggleManagement'), Integrations: mod(settings, 'IntegrationSettings'), Business: mod(settings, 'BusinessSettings'), Company: mod(() => import('./settings/BusinessSetup'), 'BusinessSetup'),
  SeoOverview: mod(seoHome, 'SeoOverview'), SeoExplorer: mod(seoHome, 'SeoExplorer'), AttractionList: mod(seoHome, 'AttractionList'), AttractionEditor: mod(seoEd, 'AttractionEditor'), SeoReports: mod(seoReports, 'SeoReports'), SeoTelegram: mod(seoTelegram, 'SeoTelegram'),
  HotelEditor: mod(seoEd, 'HotelEditor'), ItineraryEditor: mod(seoEd, 'ItineraryEditor'), ArticleEditor: mod(seoEd, 'ArticleEditor'), NodeEditor: mod(seoEd, 'NodeEditor'),
  Media: mod(seoTools, 'MediaLibrary'), Import: mod(seoTools, 'BulkImport'), Sitemap: mod(seoTools, 'SitemapPage'), Redirects: mod(seoTools, 'RedirectsPage'), Destinations: mod(seoTools, 'DestinationsPage'), PopularDestinations: mod(popularDest, 'PopularDestinations'), HandpickedStays: mod(handpicked, 'HandpickedStays'),
};

const PanelNotifications = mod(() => import('../vendor/Vendor'), 'PanelNotifications');

/**
 * Child routes of /admin. `page(el)` wraps a lazy screen (Suspense + fallback); `guard(perm, el, master)` also checks the
 * admin's permission (see components/auth/Protected.jsx). Each experience passes its own loading state.
 */
export function adminRouteChildren({ page: S, guard: P }) {
  return [
    { index: true, element: P('dashboard', <AdminDashboard />) },
    { path: 'users', element: P('users', <A.Users />) },
    { path: 'vendors', element: P('vendors', <A.Vendors />) },
    { path: 'vendors/:id', element: P('vendors', <A.VendorDetail />) },
    { path: 'properties', element: P('properties', <A.Properties />) },
    { path: 'properties/:id', element: P('properties', <A.PropertyEdit />) },
    { path: 'inventory', element: P('inventory', <A.Inventory />) },
    { path: 'deals', element: P('inventory', <A.Deals />) },
    { path: 'bookings', element: P('bookings', <A.Bookings />) },
    { path: 'reviews', element: P('reviews', <A.Reviews />) },
    { path: 'support', element: P('support', <A.Support />) },
    { path: 'ai-conversations', element: P('support', <A.AiLogs />) },
    { path: 'notifications', element: S(<PanelNotifications endpoint="/admin/notifications" />) },
    { path: 'account', element: S(<A.MyAccount />) },
    { path: 'finance/transactions', element: P('finance', <A.Transactions />) },
    { path: 'finance/refunds', element: P('finance', <A.Refunds />) },
    { path: 'finance/payouts', element: P('payouts', <A.Payouts />) },
    { path: 'finance/commission', element: P('commission', <A.Commission />) },
    { path: 'reports', element: P('revenue_reports', <A.Reports />) },
    { path: 'catalog/destinations', element: P('catalog', <A.Destinations />) },
    { path: 'catalog/handpicked', element: P('properties', <A.HandpickedStays />) },
    { path: 'catalog/popular', element: P('catalog', <A.PopularDestinations />) },
    { path: 'catalog/categories', element: P('catalog', <A.Categories />) },
    { path: 'catalog/amenities', element: P('catalog', <A.Amenities />) },
    { path: 'catalog/room-features', element: P('catalog', <A.RoomFeatures />) },
    { path: 'catalog/house-rules', element: P('catalog', <A.HouseRules />) },
    { path: 'catalog/search-tags', element: P('catalog', <A.SearchTags />) },
    { path: 'catalog/requests', element: <Navigate to="/admin/catalog/amenities?tab=requests" replace /> }, // old bookmark
    { path: 'coupons', element: P('coupons', <A.Coupons />) },
    { path: 'banners', element: P('content', <A.Banners />) },
    { path: 'pages', element: <Navigate to="/admin/pages/contact" replace /> }, // old list address
    { path: 'pages/:key', element: P('content', <A.SitePage />) },
    { path: 'faqs', element: P('content', <A.Faqs />) },
    { path: 'settings/appearance', element: P('appearance', <A.Appearance />) },
    { path: 'settings/home', element: P('appearance', <A.HomeContent />) },
    { path: 'settings/website', element: P('appearance', <A.WebsiteContent />) },
    { path: 'settings/login-page', element: P('appearance', <A.LoginPage />) },
    { path: 'settings/mobile-app', element: P('appearance', <A.MobileApp />) },
    { path: 'settings/toggles', element: P(null, <A.Toggles />, true) }, // master admin only
    { path: 'settings/features', element: <Navigate to="/admin/settings/toggles" replace /> }, // old address
    { path: 'settings/integrations', element: P('integrations', <A.Integrations />) },
    { path: 'settings/business', element: P('finance', <A.Business />) },
    { path: 'settings/company', element: P(null, <A.Company />, true) }, // master admin only
    { path: 'settings/region', element: P(null, <A.Region />, true) }, // master admin only
    { path: 'finance/reconciliation', element: P(null, <A.Reconciliation />, true) }, // master admin only
    { path: 'settings/image-storage', element: P(null, <A.ImageStorage />, true) }, // master admin only
    { path: 'broadcast', element: P(null, <A.Broadcast />, true) }, // master admin only
    { path: 'settings/messaging', element: P(null, <A.Messaging />, true) }, // master admin only
    { path: 'settings/api-markup', element: P(null, <A.ApiMarkup />, true) }, // master admin only
    { path: 'settings/env', element: P(null, <A.Env />, true) }, // master admin only
    { path: 'settings/ai', element: P(null, <A.Ai />, true) }, // master admin only
    { path: 'settings/payment-gateways', element: P(null, <A.PayGateways />, true) }, // master admin only
    { path: 'settings/cancellation-charges', element: P(null, <A.CancelCharges />, true) }, // master admin only
    { path: 'settings/supplier-wallet', element: P(null, <A.SupplierWallet />, true) }, // master admin only
    { path: 'subadmins', element: P(null, <A.Subadmins />, true) },
    { path: 'audit', element: P(null, <A.Audit />, true) },
    { path: 'seo', element: P('seo', <A.SeoOverview />) },
    { path: 'seo/explorer', element: P('seo', <A.SeoExplorer />) },
    { path: 'seo/attractions', element: P('seo', <A.AttractionList />) },
    { path: 'seo/attractions/:id', element: P('seo', <A.AttractionEditor />) },
    { path: 'seo/reports', element: P('seo', <A.SeoReports />) },
    { path: 'seo/telegram', element: P('seo', <A.SeoTelegram />) },
    { path: 'seo/hotels/:id', element: P('seo', <A.HotelEditor />) },
    { path: 'seo/itineraries/:id', element: P('seo', <A.ItineraryEditor />) },
    { path: 'seo/articles/:id', element: P('seo', <A.ArticleEditor />) },
    { path: 'seo/locations/:type/:id', element: P('seo', <A.NodeEditor />) },
    { path: 'seo/media', element: P('media', <A.Media />) },
    { path: 'seo/import', element: P('seo', <A.Import />) },
    { path: 'seo/sitemap', element: P('seo', <A.Sitemap />) },
    { path: 'seo/redirects', element: P('seo', <A.Redirects />) },
  ];
}
