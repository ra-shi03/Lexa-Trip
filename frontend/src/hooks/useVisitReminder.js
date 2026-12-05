import { useEffect } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';

/** Notes that a signed-in guest who agreed to reminders is looking at a stay. The server decides what to do with it. */
export function useVisitReminder(propertyId, stage, { checkIn, checkOut } = {}) {
  const { user } = useAuth();
  const agreed = Boolean(user?.consent?.whatsapp?.granted || user?.consent?.email?.granted);
  useEffect(() => {
    if (!agreed || !propertyId) return;
    api.post('/me/visits', { propertyId, stage, checkIn: checkIn || undefined, checkOut: checkOut || undefined }).catch(() => {});
  }, [agreed, propertyId, stage, checkIn, checkOut]);
}
