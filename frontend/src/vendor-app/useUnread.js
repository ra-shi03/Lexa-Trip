import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { useApi } from '@/hooks/useApi';
import { api } from '@/lib/api';

/** Unread notifications for the bell dot: asked again when a push arrives and when the Notifications screen is left. */
export function useUnread() {
  const onList = useLocation().pathname.startsWith('/vendor/notifications');
  const { data, reload } = useApi(() => api.get('/vendor/notifications'), [onList]);
  useEffect(() => {
    const onPush = (e) => { if (e.data?.type === 'lt-push') reload(); };
    navigator.serviceWorker?.addEventListener('message', onPush);
    return () => navigator.serviceWorker?.removeEventListener('message', onPush);
  }, [reload]);
  return onList ? 0 : (data || []).filter((x) => !x.read).length;
}
