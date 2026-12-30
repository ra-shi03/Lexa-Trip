import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './vendor-app.css';
import VendorAppRouter from './VendorAppRouter';
import { SettingsProvider } from '../context/SettingsContext';
import { AuthProvider } from '../context/AuthContext';
import { ToastProvider } from '../context/ToastContext';
import { startTranslator } from '../lib/i18n';

// The partner app installs as its own app (manifest ?app=vendor, scope /vendor/) and is named "<brand> Partner":
// SettingsContext#applyBrand reads this flag.
document.documentElement.dataset.app = 'vendor';
// Fixed-scale screen like the guest app: no pinch-zoom (the inventory calendar scrolls sideways instead)
document.querySelector('meta[name="viewport"]')?.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover');

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

startTranslator();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <SettingsProvider>
      <AuthProvider>
        <ToastProvider>
          <VendorAppRouter />
        </ToastProvider>
      </AuthProvider>
    </SettingsProvider>
  </StrictMode>,
);
