import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './app.css';
import AppRouter from './AppRouter';
import { SettingsProvider } from '../context/SettingsContext';
import { AuthProvider } from '../context/AuthContext';
import { ToastProvider } from '../context/ToastContext';
import { startTranslator } from '../lib/i18n';

// The app is a fixed-scale screen: no pinch-zoom, so it never ends up zoomed in or out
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
          <AppRouter />
        </ToastProvider>
      </AuthProvider>
    </SettingsProvider>
  </StrictMode>,
);
