import { usePanelUnread } from '@/components/panel/usePanelUnread';

/** Unread vendor notifications for the bell dot (shared logic: components/panel/usePanelUnread.js) */
export const useUnread = () => usePanelUnread('/vendor/notifications');
