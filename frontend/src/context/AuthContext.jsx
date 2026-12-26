import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, tokens, accountCache, signedInBefore, onUnauthorized, endSession, refreshSession, isTokenExpired, TOKEN_KEYS } from '../lib/api';
import { syncPush } from '../lib/push';

/**
 * Three independent sessions (guest user, vendor, admin) so one browser can be
 * logged into the guest app and a panel at the same time during testing.
 */
const Ctx = createContext(null);
const ME = { user: '/auth/user/me', vendor: '/auth/vendor/me', admin: '/auth/admin/me' };
const inflightLoad = {};

export function AuthProvider({ children }) {
  const [state, setState] = useState({ user: null, vendor: null, admin: null });
  const [ready, setReady] = useState({ user: false, vendor: false, admin: false });

  const loadRole = useCallback((role) => {
    if (inflightLoad[role]) return inflightLoad[role];
    const run = async () => {
      let t = tokens.get(role);
      if (!t && signedInBefore.get(role)) {
        // No saved token (a phone/webview that dropped its page storage) but the sign-in cookie may still be there: ask for a fresh session
        try { t = await refreshSession(role, null); } catch (e) { if (e?.response?.status === 401 && role !== 'user') signedInBefore.set(false, role); /* the cookie is gone too: genuinely signed out */ }
      }
      if (!t) { setReady((r) => ({ ...r, [role]: true })); return; }
      signedInBefore.set(true, role);
      // Only a 401 (the server says the session is over) signs the person out. A phone that has just woken up often has no
      // network for a moment: retry, and if it still fails keep the session and open with the last known account.
      const gone = (e) => e?.response?.status === 401;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          if (isTokenExpired(t)) t = await refreshSession(role, t);
          const { data } = await api.get(ME[role], undefined, { _silentAuth: true });
          accountCache.set(role, data);
          setState((s) => ({ ...s, [role]: data }));
          syncPush(role);
          setReady((r) => ({ ...r, [role]: true }));
          return;
        } catch (e) {
          if (gone(e) || !tokens.get(role)) { tokens.clear(role); setState((s) => ({ ...s, [role]: null })); break; }
          if (attempt === 3) { // still unreachable: stay signed in with what we know
            const known = accountCache.get(role);
            if (known) setState((s) => ({ ...s, [role]: known }));
            else tokens.clear(role);
            break;
          }
          await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
          t = tokens.get(role);
        }
      }
      setReady((r) => ({ ...r, [role]: true }));
    };
    inflightLoad[role] = run().finally(() => { delete inflightLoad[role]; });
    return inflightLoad[role];
  }, []);

  useEffect(() => {
    ['user', 'vendor', 'admin'].forEach(loadRole);
    const offUnauth = onUnauthorized((role) => setState((s) => ({ ...s, [role]: null })));
    // Other tabs: signing out there signs out here; signing in there loads the account here
    const onStorage = (e) => {
      const role = Object.keys(TOKEN_KEYS).find((r) => TOKEN_KEYS[r] === e.key);
      if (!role) return;
      if (!e.newValue) setState((s) => ({ ...s, [role]: null }));
      else if (!e.oldValue) loadRole(role);
    };
    window.addEventListener('storage', onStorage);
    return () => { offUnauth(); window.removeEventListener('storage', onStorage); };
  }, [loadRole]);

  const login = useCallback((role, token, account) => {
    tokens.set(role, token);
    accountCache.set(role, account);
    signedInBefore.set(true, role);
    setState((s) => ({ ...s, [role]: account }));
    syncPush(role); // a browser that already allowed notifications saves its device for this account at once
  }, []);
  const logout = useCallback((role) => {
    setState((s) => ({ ...s, [role]: null }));
    return endSession(role); // revokes the refresh token server-side + clears the cookie
  }, []);
  const refresh = useCallback((role) => loadRole(role), [loadRole]);
  const update = useCallback((role, patch) => setState((s) => ({ ...s, [role]: { ...s[role], ...patch } })), []);

  const value = useMemo(() => {
    const perms = state.admin?.effectivePermissions || [];
    return {
      ...state,
      ready,
      login,
      logout,
      refresh,
      update,
      isMaster: state.admin?.role === 'master',
      can: (...p) => state.admin?.role === 'master' || p.some((x) => perms.includes(x)),
    };
  }, [state, ready, login, logout, refresh, update]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
