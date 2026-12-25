import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { useApi } from '../../hooks/useApi';
import { api } from '../../lib/api';

/**
 * Unread notifications for the phone apps' bell dot (partner app: '/vendor/notifications', admin app: '/admin/notifications').
 * Asked again when a push arrives and when the Notifications screen is left; 0 while it is open.
 */
export function usePanelUnread(endpoint) {
  const onList = useLocation().pathname.startsWith(endpoint);
  const { data, reload } = useApi(() => api.get(endpoint), [onList, endpoint]);
  useEffect(() => {
    const onPush = (e) => { if (e.data?.type === 'lt-push') reload(); };
    navigator.serviceWorker?.addEventListener('message', onPush);
    return () => navigator.serviceWorker?.removeEventListener('message', onPush);
  }, [reload]);
  return onList ? 0 : (data || []).filter((x) => !x.read).length;
}
