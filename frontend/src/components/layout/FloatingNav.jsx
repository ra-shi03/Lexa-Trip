import { Link } from 'react-router';
import { DynIcon } from '../stay/StayComponents';
import { cx } from '../../lib/format';

/** A tab icon is a lucide icon name (admin-configured navbar) or a lucide component (partner app) */
function TabIcon({ icon: Icon, ...rest }) {
  if (typeof Icon === 'string' || !Icon) return <DynIcon name={Icon} {...rest} />;
  return <Icon {...rest} />;
}

/**
 * Floating curved-wave capsule navbar shared by the customer app, mobile web view and the partner app.
 * tabs: [{ to, label, icon, image?, spotlight?, external?, outline? }] — `outline` keeps the active icon unfilled.
 */
export function FloatingNav({ tabs, activeIdx, className }) {
  if (!tabs.length) return null;
  const spotIdx = tabs.findIndex((t) => t.spotlight);
  return (
    <nav
      className={cx('float-nav', className)}
      aria-label="App navigation"
      style={{ '--n': tabs.length, '--spot': spotIdx >= 0 ? spotIdx : 0 }}
    >
      <div className="float-nav-bg" aria-hidden="true" />
      {spotIdx >= 0 && (
        <svg className="float-nav-bump" viewBox="0 0 152 18" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0,16 C34,16 48,1 76,1 C104,1 118,16 152,16 L152,18 L0,18 Z" fill="var(--lt-card)" />
        </svg>
      )}
      <ul>
        {tabs.map((t, idx) => {
          const active = idx === activeIdx;
          const cls = cx('float-nav-item', active && 'is-active', t.outline && 'is-outline');
          const inner = t.spotlight ? (
            <span className="float-nav-spotlight" title={t.label}>
              {t.image
                ? <img src={t.image} alt="" className="float-nav-spotlight-img" />
                : <TabIcon icon={t.icon} size={26} strokeWidth={active ? 2.2 : 1.9} fill={active && !t.outline ? 'currentColor' : 'none'} />}
            </span>
          ) : (
            <>
              <span className="float-nav-icon">
                {t.image
                  ? <img src={t.image} alt="" className="float-nav-img" />
                  : <TabIcon icon={t.icon} size={21} strokeWidth={active ? 2.1 : 1.75} fill={active && !t.outline ? 'currentColor' : 'none'} />}
              </span>
              <span className="float-nav-dot" aria-hidden="true" />
            </>
          );
          return (
            <li key={`${t.key || 'tab'}-${t.to}-${idx}`} className="h-full min-w-0">
              {t.external
                ? <a href={t.to} target="_blank" rel="noopener noreferrer" aria-label={t.label} title={t.label} className={cls}>{inner}</a>
                : <Link to={t.to} aria-label={t.label} title={t.label} className={cls}>{inner}</Link>}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
