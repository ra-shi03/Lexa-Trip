import { useEffect, useRef, useState } from 'react';
import { PushPrompt } from '../panel/PushPrompt';
import { createRinger } from '../../lib/sound';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { Menu, X, LogOut, Bell, ExternalLink, ChevronDown, Lock, Search, KeyRound, Smartphone } from 'lucide-react';
import { Logo } from './Logo';
import { Avatar } from '../ui';
import { cx } from '../../lib/format';

/** Items whose name — or section name — contains every typed word */
function matching(nav, query) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return nav;
  return nav
    .map((group) => ({ ...group, items: group.items.filter((it) => words.every((w) => `${it.label} ${group.section || ''}`.toLowerCase().includes(w))) }))
    .filter((group) => group.items.length);
}

/** Sidebar menu with a search box: type to filter, ↑ ↓ to choose, Enter to open, Esc to clear. Ctrl/⌘ + K jumps to it. Also the admin phone app's sidebar. */
export function SidebarNav({ nav, onPick }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef(null);
  const list = useRef(null);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const groups = matching(nav, query);
  const results = groups.flatMap((g) => g.items);
  const searching = Boolean(query.trim());

  useEffect(() => { setQuery(''); }, [pathname]); // the full menu comes back after opening a result
  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => { if (searching) list.current?.querySelector('[data-chosen="true"]')?.scrollIntoView({ block: 'nearest' }); }, [active, searching]);
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k' || !input.current?.offsetParent) return; // hidden copy ignores it
      e.preventDefault();
      input.current.focus();
      input.current.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const onKeyDown = (e) => {
    if (e.key === 'Escape') { setQuery(''); return; }
    if (!results.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
    } else if (e.key === 'Enter' && searching) {
      e.preventDefault();
      navigate(results[active].to);
      setQuery('');
    }
  };

  return (
    <>
      <div className="px-3 pb-1">
        <label className="flex h-10 items-center gap-2.5 rounded-[calc(var(--lt-radius)-2px)] border border-white/15 bg-white/5 px-3 transition focus-within:border-primary focus-within:bg-white/10">
          <Search size={16} className="flex-none text-white/50" />
          <input ref={input} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown} type="text" autoComplete="off" spellCheck={false}
            placeholder="Search menu" aria-label="Search menu" className="min-w-0 flex-1 bg-transparent text-[13.5px] text-white outline-none placeholder:text-white/45" />
          {query && <button type="button" onClick={() => { setQuery(''); input.current?.focus(); }} aria-label="Clear menu search" className="grid h-6 w-6 flex-none place-items-center rounded-full text-white/60 hover:bg-white/15 hover:text-white"><X size={14} /></button>}
        </label>
      </div>
      <nav ref={list} className="no-scrollbar flex-1 overflow-y-auto px-3 pb-6">
        {groups.map((group, gi) => (
          <div key={group.section || gi} className="mt-4">
            {group.section && <p className="mb-1.5 px-3 text-[10px] font-bold uppercase tracking-[.14em] text-white/40">{group.section}</p>}
            {group.items.map((it) => {
              const chosen = searching && results[active] === it;
              return (
                <NavLink
                  key={it.to}
                  to={it.to}
                  end={it.end}
                  data-chosen={chosen ? "true" : undefined}
                  onClick={() => { setQuery(''); onPick?.(it); }}
                  className={({ isActive }) => cx('mb-0.5 flex h-10 items-center gap-3 rounded-[calc(var(--lt-radius)-2px)] px-3 text-[13.5px] font-medium transition', isActive ? 'bg-primary text-white' : 'text-white/75 hover:bg-white/10 hover:text-white', chosen && 'ring-2 ring-inset ring-white/60')}
                >
                  <it.icon size={17} />
                  <span className="flex-1 truncate">{it.label}</span>
                  {it.locked && <Lock size={13} className="opacity-60" aria-label="Locked until approval" />}
                  {it.badge ? <span className="rounded-full bg-white/20 px-1.5 text-[11px] font-bold">{it.badge}</span> : null}
                </NavLink>
              );
            })}
          </div>
        ))}
        {!results.length && <p className="px-3 py-6 text-center text-sm text-white/50">No menu matches “{query.trim()}”</p>}
      </nav>
    </>
  );
}

/** Rings (wallet low for the admin, new booking for a vendor) while a panel is open: checked every 20 s and right after a push. Also used by the partner app. */
export function usePanelRinger(notificationsTo) {
  useEffect(() => {
    if (!notificationsTo) return undefined;
    const check = createRinger(`${notificationsTo}`);
    check();
    const t = setInterval(check, 20_000);
    const onPush = (e) => { if (e.data?.type === 'lt-push') check(); };
    navigator.serviceWorker?.addEventListener('message', onPush);
    document.addEventListener('visibilitychange', check);
    return () => { clearInterval(t); navigator.serviceWorker?.removeEventListener('message', onPush); document.removeEventListener('visibilitychange', check); };
  }, [notificationsTo]);
}

/**
 * Shared shell for the Vendor panel and the Master/Sub-admin panel.
 * nav: [{ section?, items: [{ to, label, icon, end?, badge?, locked? }] }]
 * onAppView: optional "Switch to app view" in the account menu (vendor panel → partner app).
 */
export function PanelLayout({ nav, account, roleLabel, onLogout, homeTo, notificationsTo, passwordTo, onAppView }) {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  useEffect(() => setOpen(false), [pathname]);
  usePanelRinger(notificationsTo);

  const sidebar = (
    <div className="flex h-full flex-col bg-secondary text-white">
      <div className="flex h-16 items-center justify-between px-5">
        <Logo to={homeTo} light suffix={roleLabel} />
        <button className="lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X size={20} /></button>
      </div>
      <SidebarNav nav={nav} />
      <div className="border-t border-white/10 p-3">
        <a href="/" target="_blank" rel="noreferrer" className="flex h-10 items-center gap-3 rounded-lg px-3 text-[13px] text-white/70 hover:bg-white/10"><ExternalLink size={16} />View website</a>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-surface">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <aside className="animate-fade-up absolute inset-y-0 left-0 w-72">{sidebar}</aside>
        </div>
      )}
      <div className="lg:pl-64">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-card/95 px-4 backdrop-blur sm:px-6">
          <button className="grid h-10 w-10 place-items-center rounded-lg hover:bg-surface lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu size={20} /></button>
          <div className="ml-auto flex items-center gap-2">
            {notificationsTo && <button onClick={() => navigate(notificationsTo)} className="grid h-10 w-10 place-items-center rounded-full hover:bg-surface" aria-label="Notifications"><Bell size={19} /></button>}
            <details className="relative">
              <summary className="flex h-10 cursor-pointer list-none items-center gap-2 rounded-full pl-1 pr-2 hover:bg-surface">
                <Avatar name={account?.name} size={32} />
                <span className="hidden text-left sm:block">
                  <span className="block max-w-[160px] truncate text-sm font-semibold leading-tight">{account?.name}</span>
                  <span className="block text-[11px] text-muted">{account?.role === 'master' ? 'Master admin' : account?.role === 'subadmin' ? 'Sub-admin' : account?.businessName || roleLabel}</span>
                </span>
                <ChevronDown size={15} className="text-muted" />
              </summary>
              <div className="absolute right-0 mt-2 w-52 rounded-brand border border-line bg-card py-1.5 shadow-pop">
                <p className="truncate px-4 py-2 text-xs text-muted">{account?.email}</p>
                {passwordTo && <button onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); navigate(passwordTo); }} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-sm font-medium hover:bg-surface"><KeyRound size={16} />Change password</button>}
                {onAppView && <button onClick={onAppView} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-sm font-medium hover:bg-surface"><Smartphone size={16} />Switch to app view</button>}
                <button onClick={onLogout} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-sm font-medium text-danger hover:bg-surface"><LogOut size={16} />Sign out</button>
              </div>
            </details>
          </div>
        </header>
        <main className="mx-auto max-w-[1400px] p-4 sm:p-6 lg:p-8"><PushPrompt role={notificationsTo?.startsWith('/admin') ? 'admin' : 'vendor'} className="mb-4" /><Outlet /></main>
      </div>
    </div>
  );
}
