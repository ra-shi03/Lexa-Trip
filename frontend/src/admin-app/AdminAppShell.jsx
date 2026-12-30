import { useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigate, Link } from 'react-router';
import { ArrowLeft, Bell, Menu, X, LogOut, ExternalLink, Monitor, KeyRound, Languages } from 'lucide-react';
import { Logo } from '@/components/layout/Logo';
import { SidebarNav, usePanelRinger } from '@/components/layout/PanelLayout';
import { PushPrompt } from '@/components/panel/PushPrompt';
import { usePanelUnread } from '@/components/panel/usePanelUnread';
import { Avatar } from '@/components/ui';
import { useAdminNav } from '@/pages/admin/adminNav';
import { LanguagePicker } from '@/components/LanguagePicker';
import { useAuth } from '@/context/AuthContext';
import { switchAdminMode } from '@/lib/mode';
import { cx } from '@/lib/format';

// Screens that are not in the menu
const EXTRA = [{ to: '/admin/notifications', label: 'Notifications' }, { to: '/admin/account', label: 'My account' }];

/**
 * Which menu item a path belongs to (longest matching address) → top-bar title. A path deeper than its item
 * (a vendor's page, a property or CMS editor) is a nested screen: it gets a back arrow instead of the menu button.
 */
function screenOf(nav, path) {
  const items = [...nav.flatMap((g) => g.items), ...EXTRA];
  const hit = items
    .filter((it) => path === it.to || (it.to !== '/admin' && path.startsWith(`${it.to}/`)))
    .sort((a, b) => b.to.length - a.to.length)[0];
  if (!hit) return { title: '', parent: '/admin', nested: path !== '/admin' };
  return { title: hit.label, parent: hit.to, nested: path !== hit.to };
}

/**
 * Native-style frame of the admin app: sticky top bar (menu or back, title, bell) and a slide-in SIDEBAR with the
 * same permission-filtered menu as the desktop panel (pages/admin/adminNav.jsx), its search box and the account.
 * No bottom tabs: the admin has too many areas for tabs, so the sidebar is the navigation.
 */
export function AdminAppShell() {
  const { admin, logout, isMaster } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const nav = useAdminNav();
  const [open, setOpen] = useState(false);
  const path = pathname.replace(/\/+$/, '') || '/admin';
  usePanelRinger('/admin/notifications'); // wallet-low ring while the app is open
  const unread = usePanelUnread('/admin/notifications');

  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [pathname]);
  useEffect(() => { // the page behind the open sidebar does not scroll; Esc closes it
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = ''; window.removeEventListener('keydown', onKey); };
  }, [open]);

  const { title, parent, nested } = screenOf(nav, path);
  // in-app history first (React Router keeps its index in history.state); a deep link goes to the screen above it
  const back = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate(parent === path ? '/admin' : parent, { replace: true }));
  const signOut = () => { logout('admin'); navigate('/admin/login', { replace: true }); };
  const roleLabel = isMaster ? 'Admin' : 'Sub-admin';
  const iconBtn = 'grid h-10 w-10 flex-none place-items-center rounded-full bg-surface text-ink transition hover:bg-line active:scale-90';

  return (
    <div className="papp-frame pb-10">
      <header className="papp-header z-30 border-b border-line bg-bg/95 backdrop-blur">
        <div className="flex h-16 items-center gap-2 px-3">
          {nested
            ? <button onClick={back} className={iconBtn} aria-label="Back"><ArrowLeft size={20} /></button>
            : <button onClick={() => setOpen(true)} className={iconBtn} aria-label="Open menu" aria-expanded={open}><Menu size={20} /></button>}
          <h1 className="flex-1 truncate font-display text-lg font-extrabold">{title || roleLabel}</h1>
          {nested && <button onClick={() => setOpen(true)} className={iconBtn} aria-label="Open menu"><Menu size={19} /></button>}
          {!path.startsWith('/admin/notifications') && (
            <button onClick={() => navigate('/admin/notifications')} className={cx(iconBtn, 'relative')} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
              <Bell size={20} />
              {unread > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[10px] font-bold text-white ring-2 ring-bg">{unread > 99 ? '99+' : unread}</span>}
            </button>
          )}
        </div>
      </header>

      {!nested && <PushPrompt role="admin" className="mx-4 mt-3" />}
      {/* a nested screen (one vendor, one property, an editor) keeps its own heading: it names the record, the top bar only the area */}
      <main className={cx('papp-main px-4 py-4', nested && 'keep-page-title')}><Outlet /></main>

      {open && (
        <div className="admin-drawer-wrap" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="admin-drawer-backdrop absolute inset-0 bg-black/45" onClick={() => setOpen(false)} />
          <aside className="admin-drawer papp-chrome absolute inset-y-0 left-0 flex w-[84%] max-w-[320px] flex-col bg-secondary pt-safe text-white shadow-pop">
            <div className="flex h-16 flex-none items-center justify-between pl-5 pr-3">
              <Logo to="/admin" light suffix={roleLabel} />
              <button onClick={() => setOpen(false)} className="grid h-10 w-10 place-items-center rounded-full text-white/80 hover:bg-white/10 active:scale-90" aria-label="Close menu"><X size={20} /></button>
            </div>
            <Link to="/admin/account" className="mx-3 mb-3 flex flex-none items-center gap-3 rounded-2xl bg-white/[.07] p-3 transition hover:bg-white/10 active:scale-[.98]">
              <Avatar name={admin?.name} size={40} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold">{admin?.name}</span>
                <span className="block truncate text-xs text-white/60">{isMaster ? 'Master admin' : 'Sub-admin'} · {admin?.email}</span>
              </span>
              <KeyRound size={16} className="flex-none text-white/50" aria-label="My account" />
            </Link>
            <SidebarNav nav={nav} onPick={() => setOpen(false)} />
            <div className="pb-safe flex-none border-t border-white/10 p-3 text-[13.5px]">
              {import.meta.env.VITE_APP_MODE !== 'admin' && ( /* an admin build (dist-admin) has no desktop panel */
                <button onClick={() => switchAdminMode('web')} className="flex h-10 w-full items-center gap-3 rounded-lg px-3 text-white/75 hover:bg-white/10"><Monitor size={16} />Open the desktop panel</button>
              )}
              <LanguagePicker>{(choose) => <button onClick={choose} className="flex h-10 w-full items-center gap-3 rounded-lg px-3 text-white/75 hover:bg-white/10"><Languages size={16} />Language</button>}</LanguagePicker>
              <a href="/" target="_blank" rel="noreferrer" className="flex h-10 items-center gap-3 rounded-lg px-3 text-white/75 hover:bg-white/10"><ExternalLink size={16} />View website</a>
              <button onClick={signOut} className="flex h-10 w-full items-center gap-3 rounded-lg px-3 font-semibold text-white hover:bg-white/10"><LogOut size={16} />Sign out</button>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
