import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  ChevronLeft, ChevronRight, ChevronDown, Calendar, Layers, Utensils, BedDouble,
  IndianRupee, Search, RotateCcw, Lock, Ban, Check, Building2, Plug, X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useApi, useDebounce, useOutside } from '../../hooks/useApi';
import { useSettings } from '../../context/SettingsContext';
import { useToast } from '../../context/ToastContext';
import { Button, Img, Skeleton, Alert, EmptyState } from '../ui';
import { isoDate, addDays, money, cx } from '../../lib/format';
import { CellEditModal, BulkUpdateModal, RestrictionsModal, StopSaleModal } from './InventoryModals';

const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MEAL_LABELS = {
  EP: 'Room Only',
  CP: 'Room + Breakfast',
  MAP: 'Breakfast + Dinner',
  AP: 'All Meals',
};

function monthOptions() {
  const now = new Date();
  const baseY = now.getUTCFullYear();
  const baseM = now.getUTCMonth();
  return Array.from({ length: 14 }, (_, i) => {
    const d = new Date(Date.UTC(baseY, baseM + i, 1));
    const ym = d.toISOString().slice(0, 7);
    return { value: ym, label: `${MONTHS_SHORT[d.getUTCMonth()]} ${d.getUTCFullYear()}` };
  });
}

function formatColDate(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  const day = DAYS_SHORT[d.getUTCDay()];
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mon = MONTHS_SHORT[d.getUTCMonth()];
  return { day, label: `${dd} ${mon}`, isWeekend: [0, 6].includes(d.getUTCDay()) };
}

/**
 * Rate & Availability Calendar (Room Category × Meal Plans × Dates):
 * - Inline cell editing for room & meal plan rates
 * - Clickable availability cells for stock, blocks, stop-sale & restrictions
 * - Multi-tab Bulk Update (Rates & Availability, Meal Plan Rates, Copy / Clone Dates)
 * - Dedicated Restrictions (Min/Max LOS, CTA, CTD) and Stop Sale controls
 */
export function InventoryGrid({ apiBase, propertyId }) {
  const { booking } = useSettings();
  const currency = booking?.currency || 'INR';
  const todayIso = isoDate(new Date());
  const [from, setFrom] = useState(todayIso);
  const days = 10;
  const { data, loading, error, reload } = useApi(
    () => api.get(`${apiBase}/properties/${propertyId}/inventory`, { from, days }),
    [propertyId, from],
    { enabled: Boolean(propertyId), live: 'inventory' },
  );
  const toast = useToast();

  // Filter bar state (Apply / Reset)
  const [draftFilter, setDraftFilter] = useState({ roomId: 'all', mealPlan: 'all', currency });
  const [filter, setFilter] = useState({ roomId: 'all', mealPlan: 'all', currency });

  // Reset filters when property changes
  useEffect(() => {
    const init = { roomId: 'all', mealPlan: 'all', currency };
    setDraftFilter(init);
    setFilter(init);
  }, [propertyId, currency]);

  // Inline price editor state: { roomTypeId, date, planCode, isBasePlan, value }
  const [inline, setInline] = useState(null);
  const [savingCell, setSavingCell] = useState(false);

  // Modals
  const [cellModal, setCellModal] = useState(null);
  const [bulkTab, setBulkTab] = useState(null); // 'rates' | 'plans' | 'clone' | null
  const [restrictionsOpen, setRestrictionsOpen] = useState(false);
  const [stopSaleOpen, setStopSaleOpen] = useState(false);

  const months = useMemo(() => monthOptions(), []);
  const activeMonth = from.slice(0, 7);
  const dates = useMemo(() => Array.from({ length: days }, (_, i) => isoDate(addDays(from, i))), [from]);

  const rows = useMemo(() => {
    if (!data) return [];
    return data
      .filter((r) => filter.roomId === 'all' || r.roomType._id === filter.roomId)
      .map((r) => {
        const plans = (r.roomType.ratePlans || []).filter(
          (p) => filter.mealPlan === 'all' || p.mealPlan === filter.mealPlan,
        );
        return { ...r, visiblePlans: plans };
      })
      .filter((r) => filter.mealPlan === 'all' || r.visiblePlans.length > 0);
  }, [data, filter]);

  if (!propertyId) {
    return (
      <div className="card">
        <EmptyState title="Select a property" text="Choose a property above to manage its rate & availability calendar." />
      </div>
    );
  }
  if (error) return <Alert tone="danger">{error.message}</Alert>;

  const saveInlinePrice = async () => {
    if (!inline || savingCell) return;
    const raw = inline.value.trim();
    const current = String(inline.original ?? '');
    if (raw === current) { setInline(null); return; }

    setSavingCell(true);
    try {
      if (inline.isBasePlan) {
        const val = raw === '' ? null : Math.max(0, Number(raw));
        await api.put(`${apiBase}/properties/${propertyId}/inventory`, {
          roomTypeIds: [inline.roomTypeId],
          from: inline.date,
          to: inline.date,
          set: { price: val },
        });
      } else {
        const val = raw === '' ? null : Math.max(0, Number(raw));
        await api.put(`${apiBase}/properties/${propertyId}/inventory`, {
          roomTypeIds: [inline.roomTypeId],
          from: inline.date,
          to: inline.date,
          planPrices: { [inline.planCode]: val },
        });
      }
      toast.success(`Rate updated for ${inline.date}`);
      setInline(null);
      reload();
    } catch (e) {
      toast.error(e);
    } finally {
      setSavingCell(false);
    }
  };

  const applyFilters = (e) => {
    e?.preventDefault();
    setFilter(draftFilter);
  };

  const resetFilters = () => {
    const def = { roomId: 'all', mealPlan: 'all', currency };
    setDraftFilter(def);
    setFilter(def);
  };

  const handleMonthChange = (ym) => {
    if (!ym) return;
    const first = `${ym}-01`;
    setFrom(first < todayIso ? todayIso : first);
  };

  return (
    <div className="space-y-4">
      {/* Top Action Bar: Month navigator + Bulk Update CTA */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-brand border border-line bg-card p-1 shadow-xs">
            <button
              type="button"
              aria-label="Previous 10 days"
              onClick={() => setFrom(isoDate(addDays(from, -days)))}
              className="grid h-8 w-8 place-items-center rounded-lg text-ink transition hover:bg-surface"
            >
              <ChevronLeft size={16} />
            </button>
            <div className="relative flex items-center gap-1.5 px-2">
              <Calendar size={15} className="text-primary" />
              <select
                aria-label="Select month"
                value={months.some((m) => m.value === activeMonth) ? activeMonth : ''}
                onChange={(e) => handleMonthChange(e.target.value)}
                className="cursor-pointer bg-transparent pr-5 text-sm font-extrabold text-ink outline-none"
              >
                {!months.some((m) => m.value === activeMonth) && (
                  <option value="">{formatColDate(from).label.slice(3)} {from.slice(0, 4)}</option>
                )}
                {months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </div>
            <button
              type="button"
              aria-label="Next 10 days"
              onClick={() => setFrom(isoDate(addDays(from, days)))}
              className="grid h-8 w-8 place-items-center rounded-lg text-ink transition hover:bg-surface"
            >
              <ChevronRight size={16} />
            </button>
          </div>
          {from !== todayIso && (
            <Button variant="outline" size="sm" onClick={() => setFrom(todayIso)}>Today</Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" icon={Lock} disabled={!data?.length} onClick={() => setRestrictionsOpen(true)}>
            Restrictions
          </Button>
          <Button variant="outline" size="sm" icon={Ban} disabled={!data?.length} className="text-danger hover:border-danger" onClick={() => setStopSaleOpen(true)}>
            Stop Sale
          </Button>
          <Button size="sm" icon={Layers} disabled={!data?.length} onClick={() => setBulkTab('rates')}>
            Bulk Update
          </Button>
        </div>
      </div>

      {/* Filter Bar */}
      <form onSubmit={applyFilters} className="card grid items-end gap-3 p-4 md:grid-cols-[1fr_1fr_0.75fr_auto_auto]">
        <div>
          <label className="field-label">Room Category</label>
          <div className="relative">
            <BedDouble size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <select
              className="input h-10 !pl-9 text-sm font-semibold"
              value={draftFilter.roomId}
              onChange={(e) => setDraftFilter({ ...draftFilter, roomId: e.target.value })}
            >
              <option value="all">All Room Categories</option>
              {(data || []).map((r) => (
                <option key={r.roomType._id} value={r.roomType._id}>{r.roomType.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="field-label">Meal Plan (Rate Type)</label>
          <div className="relative">
            <Utensils size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <select
              className="input h-10 !pl-9 text-sm font-semibold"
              value={draftFilter.mealPlan}
              onChange={(e) => setDraftFilter({ ...draftFilter, mealPlan: e.target.value })}
            >
              <option value="all">All Meal Plans</option>
              <option value="EP">EP (Room Only)</option>
              <option value="CP">CP (Room + Breakfast)</option>
              <option value="MAP">MAP (Breakfast + Dinner)</option>
              <option value="AP">AP (All Meals)</option>
            </select>
          </div>
        </div>

        <div>
          <label className="field-label">Currency</label>
          <div className="relative">
            <IndianRupee size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <select
              className="input h-10 !pl-8 text-sm font-semibold"
              value={draftFilter.currency}
              onChange={(e) => setDraftFilter({ ...draftFilter, currency: e.target.value })}
            >
              <option value={currency}>{currency} ({currency === 'INR' ? '₹' : currency})</option>
            </select>
          </div>
        </div>

        <Button type="submit" variant="secondary" size="sm" icon={Search} className="h-10 px-5">
          Apply
        </Button>
        <Button type="button" variant="outline" size="sm" icon={RotateCcw} className="h-10 px-4" onClick={resetFilters}>
          Reset
        </Button>
      </form>

      {/* Main Matrix Table: Room Category × Plans × Dates */}
      <div className="card overflow-hidden">
        {loading && !data ? (
          <Skeleton className="m-4 h-64" />
        ) : !rows.length ? (
          <EmptyState
            icon={BedDouble}
            title={data?.length ? 'No matching rooms or meal plans' : 'No active rooms yet'}
            text={data?.length ? 'Try resetting your Room Category or Meal Plan filter.' : 'Add room types and rate plans to this property before managing inventory and rates.'}
            action={data?.length
              ? <Button variant="outline" onClick={resetFilters}>Reset filters</Button>
              : <Button to={`${apiBase}/properties/${propertyId}?tab=rooms`}>Add room types</Button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1040px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-line bg-surface">
                  <th className="sticky left-0 z-20 w-[210px] min-w-[200px] border-r border-line bg-surface px-4 py-3 text-left text-xs font-extrabold uppercase tracking-wide text-ink">
                    Room Category
                  </th>
                  <th className="w-[180px] min-w-[170px] border-r border-line bg-surface px-3 py-3 text-left text-xs font-extrabold uppercase tracking-wide text-ink">
                    Plan
                  </th>
                  {dates.map((d) => {
                    const col = formatColDate(d);
                    return (
                      <th
                        key={d}
                        className={cx(
                          'min-w-[88px] border-r border-line/70 px-2 py-2.5 text-center last:border-r-0',
                          col.isWeekend && 'bg-danger/[0.06]',
                        )}
                      >
                        <span className={cx('block text-[11px] font-bold', col.isWeekend ? 'text-danger' : 'text-muted')}>
                          {col.day}
                        </span>
                        <span className={cx('block text-xs font-extrabold', col.isWeekend ? 'text-danger' : 'text-ink')}>
                          {col.label}
                        </span>
                      </th>
                    );
                  })}
                </tr>
              </thead>

              <tbody>
                {rows.map((row) => {
                  const rt = row.roomType;
                  const plans = row.visiblePlans;
                  const rowSpan = plans.length + 1;
                  return (
                    <RoomBlock
                      key={rt._id}
                      roomType={rt}
                      plans={plans}
                      rowSpan={rowSpan}
                      cells={row.cells}
                      dates={dates}
                      inline={inline}
                      savingCell={savingCell}
                      onStartInline={setInline}
                      onChangeInline={(val) => setInline((prev) => (prev ? { ...prev, value: val } : null))}
                      onCommitInline={saveInlinePrice}
                      onCancelInline={() => setInline(null)}
                      onOpenCell={(d, cell) => setCellModal({ roomType: rt, date: d, cell })}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Helpful legend strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-muted">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-success/25" />Available (&gt;2)</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-warning/30" />Low stock (1–2)</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-danger/25" />Stop Sale / Sold out</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-primary" />Date rate override</span>
        </div>
        <p>Click any price box to edit inline · Click any Availability pill for stock, stop-sale &amp; restrictions.</p>
      </div>

      {/* Bottom 4 Feature / Quick-Action Cards (matching client reference) */}
      <div className="grid gap-4 pt-2 sm:grid-cols-2 xl:grid-cols-4">
        <FeatureCard
          icon={Utensils}
          title="Meal Plan (Rate Type) – Codes"
          items={[
            <><b>EP</b> &nbsp;=&nbsp; European Plan (Room Only)</>,
            <><b>CP</b> &nbsp;=&nbsp; Continental Plan (Room + Breakfast)</>,
            <><b>MAP</b> = Modified American Plan (Breakfast + Dinner)</>,
            <><b>AP</b> &nbsp;=&nbsp; American Plan (Breakfast + Lunch + Dinner)</>,
          ]}
          plain
        />

        <FeatureCard
          icon={Layers}
          title="Bulk Update"
          items={[
            { label: 'Update Rates for Multiple Dates', onClick: () => (data?.length ? setBulkTab('rates') : toast.info('Add at least one active room type first')) },
            { label: 'Update Availability (Inventory)', onClick: () => (data?.length ? setBulkTab('rates') : toast.info('Add at least one active room type first')) },
            { label: 'Update Meal Plan Rates', onClick: () => (data?.length ? setBulkTab('plans') : toast.info('Add at least one active room type first')) },
            { label: 'Copy Rates / Clone to Next Dates', onClick: () => (data?.length ? setBulkTab('clone') : toast.info('Add at least one active room type first')) },
          ]}
          onAction={() => (data?.length ? setBulkTab('rates') : toast.info('Add at least one active room type first'))}
          actionLabel="Open Bulk Update"
        />

        <FeatureCard
          icon={Lock}
          title="Restrictions"
          items={[
            { label: 'Minimum Length of Stay (Min LOS)', onClick: () => (data?.length ? setRestrictionsOpen(true) : toast.info('Add at least one active room type first')) },
            { label: 'Maximum Length of Stay (Max LOS)', onClick: () => (data?.length ? setRestrictionsOpen(true) : toast.info('Add at least one active room type first')) },
            { label: 'Check-in / Check-out Restrictions', onClick: () => (data?.length ? setRestrictionsOpen(true) : toast.info('Add at least one active room type first')) },
            { label: 'Closed to Arrival (CTA)', onClick: () => (data?.length ? setRestrictionsOpen(true) : toast.info('Add at least one active room type first')) },
            { label: 'Closed to Departure (CTD)', onClick: () => (data?.length ? setRestrictionsOpen(true) : toast.info('Add at least one active room type first')) },
          ]}
          onAction={() => (data?.length ? setRestrictionsOpen(true) : toast.info('Add at least one active room type first'))}
          actionLabel="Manage Restrictions"
        />

        <FeatureCard
          icon={Ban}
          tone="danger"
          title="Stop Sale"
          items={[
            { label: 'Block Sales for Selected Dates', onClick: () => (data?.length ? setStopSaleOpen(true) : toast.info('Add at least one active room type first')) },
            { label: 'Room Category Wise Stop Sale', onClick: () => (data?.length ? setStopSaleOpen(true) : toast.info('Add at least one active room type first')) },
            { label: 'Full Property Stop Sale', onClick: () => (data?.length ? setStopSaleOpen(true) : toast.info('Add at least one active room type first')) },
            { label: 'Re-open Anytime', onClick: () => (data?.length ? setStopSaleOpen(true) : toast.info('Add at least one active room type first')) },
          ]}
          onAction={() => (data?.length ? setStopSaleOpen(true) : toast.info('Add at least one active room type first'))}
          actionLabel="Stop Sale Control"
        />
      </div>

      {/* Modals */}
      <CellEditModal
        key={cellModal ? `${cellModal.roomType._id}-${cellModal.date}` : 'closed'}
        state={cellModal}
        apiBase={apiBase}
        propertyId={propertyId}
        onClose={() => setCellModal(null)}
        onSaved={() => { setCellModal(null); reload(); }}
      />

      {bulkTab && (
        <BulkUpdateModal
          open
          initialTab={bulkTab}
          rooms={data || []}
          defaultRoomIds={filter.roomId !== 'all' ? [filter.roomId] : undefined}
          defaultFrom={from}
          apiBase={apiBase}
          propertyId={propertyId}
          onClose={() => setBulkTab(null)}
          onSaved={() => { setBulkTab(null); reload(); }}
        />
      )}

      {restrictionsOpen && (
        <RestrictionsModal
          open
          rooms={data || []}
          defaultRoomIds={filter.roomId !== 'all' ? [filter.roomId] : undefined}
          defaultFrom={from}
          apiBase={apiBase}
          propertyId={propertyId}
          onClose={() => setRestrictionsOpen(false)}
          onSaved={() => { setRestrictionsOpen(false); reload(); }}
        />
      )}

      {stopSaleOpen && (
        <StopSaleModal
          open
          rooms={data || []}
          defaultRoomIds={filter.roomId !== 'all' ? [filter.roomId] : undefined}
          defaultFrom={from}
          apiBase={apiBase}
          propertyId={propertyId}
          onClose={() => setStopSaleOpen(false)}
          onSaved={() => { setStopSaleOpen(false); reload(); }}
        />
      )}
    </div>
  );
}

function RoomBlock({
  roomType: rt,
  plans,
  rowSpan,
  cells,
  dates,
  inline,
  savingCell,
  onStartInline,
  onChangeInline,
  onCommitInline,
  onCancelInline,
  onOpenCell,
}) {
  const cellMap = useMemo(() => new Map(cells.map((c) => [c.date, c])), [cells]);

  return (
    <>
      {plans.map((plan, pIdx) => {
        const isBasePlan = (plan.mealPlan || 'EP') === 'EP' && (plan.priceAdjustment || 0) === 0;
        const shortDesc = MEAL_LABELS[plan.mealPlan] || plan.name;

        return (
          <tr key={`${rt._id}-${plan.code}`} className={cx('border-b border-line/60', pIdx === 0 && 'border-t-2 border-t-line')}>
            {pIdx === 0 && (
              <td
                rowSpan={rowSpan}
                className="sticky left-0 z-10 border-r border-line bg-card px-4 py-3 align-top"
              >
                <div className="space-y-2">
                  {rt.image ? (
                    <Img src={rt.image} alt={rt.name} className="h-20 w-full rounded-lg object-cover" />
                  ) : (
                    <div className="grid h-20 w-full place-items-center rounded-lg bg-surface text-muted">
                      <BedDouble size={24} />
                    </div>
                  )}
                  <div>
                    <p className="font-extrabold leading-snug text-ink">{rt.name}</p>
                    <p className="text-xs font-medium text-muted">
                      (Max {rt.maxAdults || rt.maxOccupancy || 2} Adults{rt.maxChildren > 0 ? `, ${rt.maxChildren} Child` : ''})
                    </p>
                  </div>
                </div>
              </td>
            )}

            <td className="border-r border-line bg-card px-3 py-2 align-middle">
              <p className="text-xs font-extrabold text-ink">
                {plan.mealPlan || 'EP'}{' '}
                <span className="font-medium text-muted">({shortDesc})</span>
              </p>
              {plans.filter((x) => x.mealPlan === plan.mealPlan).length > 1 && (
                <p className="text-[10px] font-semibold text-muted">
                  {plan.code}{!plan.refundable ? ' · Non-ref' : ''}
                </p>
              )}
            </td>

            {dates.map((d) => {
              const c = cellMap.get(d);
              const col = formatColDate(d);
              const hasPlanOverride = c?.planPrices?.[plan.code] !== undefined && c?.planPrices?.[plan.code] !== null;
              const baseVal = c?.effectiveBasePrice ?? rt.basePrice ?? 0;
              const val = hasPlanOverride ? Number(c.planPrices[plan.code]) : Math.max(0, baseVal + (plan.priceAdjustment || 0));
              const hasBaseOverride = isBasePlan && c?.price !== null && c?.price !== undefined;
              const isOverridden = hasPlanOverride || hasBaseOverride;
              const editing = inline?.roomTypeId === rt._id && inline?.date === d && inline?.planCode === plan.code;

              return (
                <td
                  key={d}
                  className={cx(
                    'border-r border-line/60 px-1.5 py-1.5 text-center last:border-r-0',
                    col.isWeekend && 'bg-danger/[0.03]',
                  )}
                >
                  {editing ? (
                    <input
                      autoFocus
                      type="number"
                      min={0}
                      disabled={savingCell}
                      value={inline.value}
                      onChange={(e) => onChangeInline(e.target.value)}
                      onBlur={onCommitInline}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                        if (e.key === 'Escape') onCancelInline();
                      }}
                      className="h-8 w-full rounded-md border-2 border-primary bg-card px-1 text-center text-xs font-extrabold text-ink outline-none tabular-nums"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => onStartInline({
                        roomTypeId: rt._id,
                        date: d,
                        planCode: plan.code,
                        isBasePlan,
                        value: String(Math.round(val)),
                        original: Math.round(val),
                      })}
                      title={c?.closed ? 'Stop Sale active — click to edit rate' : 'Click to edit rate'}
                      className={cx(
                        'relative flex h-8 w-full items-center justify-center rounded-md border px-1.5 text-xs font-bold tabular-nums transition hover:border-primary hover:bg-primary-soft/35',
                        c?.closed
                          ? 'border-danger/30 bg-danger/5 text-muted line-through'
                          : isOverridden
                            ? 'border-primary/50 bg-primary-soft/30 text-primary'
                            : 'border-line bg-card text-ink',
                      )}
                    >
                      {money(val)}
                    </button>
                  )}
                </td>
              );
            })}
          </tr>
        );
      })}

      {/* Availability (Rooms) row */}
      <tr className="border-b-2 border-line bg-surface/50">
        <td className="border-r border-line bg-surface/70 px-3 py-2">
          <span className="flex items-center gap-1.5 text-xs font-extrabold text-ink">
            <BedDouble size={14} className="text-primary" />
            Availability (Rooms)
          </span>
        </td>

        {dates.map((d) => {
          const c = cellMap.get(d);
          const col = formatColDate(d);
          const avail = c ? c.available : rt.totalRooms;
          const closed = Boolean(c?.closed);
          const low = !closed && avail > 0 && avail <= 2;
          const hasRestr = c && (c.minStay > 1 || c.maxStay > 0 || c.cta || c.ctd);
          const tags = [
            c?.minStay > 1 && `Min ${c.minStay}`,
            c?.maxStay > 0 && `Max ${c.maxStay}`,
            c?.cta && 'CTA',
            c?.ctd && 'CTD',
          ].filter(Boolean);

          return (
            <td
              key={d}
              className={cx(
                'border-r border-line/60 px-1.5 py-1.5 text-center last:border-r-0',
                col.isWeekend && 'bg-danger/[0.04]',
              )}
            >
              <button
                type="button"
                onClick={() => onOpenCell(d, c)}
                title={c ? `Total ${c.total} · Booked ${c.booked} · Blocked ${c.blocked}${closed ? ' · STOP SALE' : ''}${tags.length ? ` · ${tags.join(', ')}` : ''}` : 'Click to edit'}
                className={cx(
                  'w-full rounded-md px-1.5 py-1 text-center transition hover:ring-2 hover:ring-primary/40',
                  closed || avail === 0
                    ? 'bg-danger/15 text-danger'
                    : low
                      ? 'bg-warning/20 text-warning'
                      : 'bg-success/15 text-success',
                )}
              >
                <span className="block text-xs font-extrabold tabular-nums">
                  {closed ? 'Stop' : avail}
                </span>
                {(hasRestr || (c?.booked > 0)) && (
                  <span className="block truncate text-[9px] font-bold opacity-85">
                    {tags.length ? tags.join('·') : `${c.booked} bkd`}
                  </span>
                )}
              </button>
            </td>
          );
        })}
      </tr>
    </>
  );
}

function FeatureCard({ icon: Icon, tone = 'primary', title, items, plain, onAction, actionLabel }) {
  return (
    <div className="card flex flex-col p-4">
      <div className="mb-3 flex items-center gap-2.5">
        <span className={cx(
          'grid h-9 w-9 flex-none place-items-center rounded-xl',
          tone === 'danger' ? 'bg-danger/10 text-danger' : 'bg-primary-soft text-primary',
        )}>
          <Icon size={18} />
        </span>
        <h3 className="text-sm font-extrabold text-ink">{title}</h3>
      </div>

      <ul className="flex-1 space-y-1.5 text-xs text-muted">
        {items.map((item, idx) => (
          plain ? (
            <li key={idx} className="leading-relaxed text-ink/85">{item}</li>
          ) : (
            <li key={idx}>
              <button
                type="button"
                onClick={item.onClick}
                className="flex w-full items-start gap-1.5 text-left font-medium text-ink/85 transition hover:text-primary"
              >
                <Check size={13} strokeWidth={3} className="mt-0.5 flex-none text-primary" />
                <span>{item.label}</span>
              </button>
            </li>
          )
        ))}
      </ul>

      {onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-3 self-start text-xs font-bold text-primary hover:underline"
        >
          {actionLabel} →
        </button>
      )}
    </div>
  );
}

/** Searchable hotel/property combobox — instant local filter + live backend search for large catalogs */
function PropertySearchPicker({ apiBase, props = [], selected, activeProp, onSelect }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [cursor, setCursor] = useState(0);
  const debouncedQ = useDebounce(q.trim(), 220);
  const boxRef = useRef(null);
  const inputRef = useRef(null);

  useOutside(boxRef, () => setOpen(false), open);

  const { data: remote, loading: searching } = useApi(
    () => api.get(`${apiBase}/properties`, { q: debouncedQ, limit: 30 }),
    [apiBase, debouncedQ],
    { enabled: open && debouncedQ.length >= 2 },
  );

  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return props;
    const local = props.filter((p) => {
      const hay = [p.name, p.address?.city?.name, p.address?.area, p.vendor?.businessName, p.status]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(term);
    });
    if (!remote?.length) return local;
    const seen = new Set(local.map((p) => p._id));
    return [...local, ...remote.filter((p) => !seen.has(p._id))];
  }, [props, remote, q]);

  useEffect(() => { setCursor(0); }, [q, open]);
  useEffect(() => { if (open) setTimeout(() => inputRef.current?.focus(), 20); }, [open]);

  const choose = (id) => {
    onSelect(id);
    setOpen(false);
    setQ('');
  };

  const onKeyDown = (e) => {
    if (!open) return;
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(list.length - 1, c + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(0, c - 1)); }
    else if (e.key === 'Enter' && list[cursor]) { e.preventDefault(); choose(list[cursor]._id); }
  };

  const labelFor = (p) => [
    p.name,
    p.address?.city?.name && `(${p.address.city.name})`,
    apiBase === '/admin' && p.vendor?.businessName && `· ${p.vendor.businessName}`,
  ].filter(Boolean).join(' ');

  return (
    <div ref={boxRef} className="relative min-w-0 flex-1" onKeyDown={onKeyDown}>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((v) => !v)}
        className={cx(
          'flex h-11 w-full items-center gap-2.5 rounded-brand border bg-card px-3 text-left transition hover:border-primary/60',
          open ? 'border-primary ring-2 ring-primary/15' : 'border-line',
        )}
      >
        <Building2 size={17} className="flex-none text-primary" />
        {activeProp ? (
          <span className="min-w-0 flex-1 truncate text-sm font-bold text-ink">
            {labelFor(activeProp)}
          </span>
        ) : (
          <span className="min-w-0 flex-1 truncate text-sm text-muted">Search or select a hotel…</span>
        )}
        <ChevronDown size={16} className={cx('flex-none text-muted transition', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="animate-fade-up absolute left-0 right-0 top-[calc(100%+6px)] z-40 overflow-hidden rounded-2xl border border-line bg-card shadow-pop">
          <div className="border-b border-line p-2.5">
            <div className="relative">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={apiBase === '/admin' ? 'Search hotel by name, city, area or vendor…' : 'Search your property by name or city…'}
                className="input h-10 !pl-9 !pr-8 text-sm"
              />
              {q && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setQ('')}
                  className="absolute right-2.5 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-surface hover:text-ink"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          <ul role="listbox" className="max-h-72 divide-y divide-line/60 overflow-y-auto p-1.5">
            {searching && !list.length ? (
              <li className="px-3 py-6 text-center text-xs text-muted">Searching hotels…</li>
            ) : !list.length ? (
              <li className="px-3 py-6 text-center text-xs text-muted">No hotels match “{q}”</li>
            ) : (
              list.map((p, idx) => {
                const isSelected = p._id === selected;
                const isActive = idx === cursor;
                return (
                  <li key={p._id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setCursor(idx)}
                      onClick={() => choose(p._id)}
                      className={cx(
                        'flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition',
                        isSelected ? 'bg-primary-soft/60' : isActive ? 'bg-surface' : 'hover:bg-surface',
                      )}
                    >
                      {p.images?.[0]?.url ? (
                        <Img src={p.images[0].url} alt={p.name} className="h-9 w-12 flex-none rounded-lg object-cover" />
                      ) : (
                        <span className="grid h-9 w-12 flex-none place-items-center rounded-lg bg-surface text-muted">
                          <BedDouble size={16} />
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className={cx('truncate text-sm font-bold', isSelected ? 'text-primary' : 'text-ink')}>
                          {p.name}
                        </p>
                        <p className="truncate text-xs text-muted">
                          {[p.address?.city?.name, p.address?.area, apiBase === '/admin' && p.vendor?.businessName]
                            .filter(Boolean)
                            .join(' · ') || 'No location set'}
                        </p>
                      </div>
                      <span className={cx('badge flex-none', p.status === 'approved' ? 'badge-success' : 'badge-warning')}>
                        {p.status === 'approved' ? 'Active' : p.status}
                      </span>
                      {isSelected && <Check size={15} strokeWidth={3} className="flex-none text-primary" />}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Property picker + Rate & Availability Calendar (used by vendor & admin inventory pages) */
export function InventoryPage({ apiBase }) {
  const [sp, setSp] = useSearchParams();
  const { data: props, loading: propsLoading } = useApi(() => api.get(`${apiBase}/properties`, { limit: 200 }), []);
  const pid = sp.get('property') || '';
  const needDirect = Boolean(pid && props && !props.some((p) => p._id === pid));
  const { data: directProp } = useApi(() => api.get(`${apiBase}/properties/${pid}`), [apiBase, pid], { enabled: needDirect });

  const allProps = useMemo(() => {
    if (!props) return [];
    if (directProp && !props.some((p) => p._id === directProp._id)) return [directProp, ...props];
    return props;
  }, [props, directProp]);

  const selected = (allProps.some((p) => p._id === pid) ? pid : allProps[0]?._id) || '';
  const activeProp = allProps.find((p) => p._id === selected);
  const cm = activeProp?.channelManager;

  const pickProperty = (id) => {
    const next = new URLSearchParams(sp);
    if (id) next.set('property', id);
    else next.delete('property');
    setSp(next, { replace: true });
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="grid h-12 w-12 flex-none place-items-center rounded-2xl bg-primary-soft text-primary">
            <Calendar size={24} />
          </span>
          <div>
            <h1 className="text-2xl font-extrabold leading-tight">Rate &amp; Availability Calendar</h1>
            <p className="text-sm text-muted">Manage room rates, inventory, meal plans and restrictions in one place.</p>
          </div>
        </div>

        {activeProp && (
          <div className="flex flex-wrap items-center gap-2">
            <span className={cx('badge', activeProp.status === 'approved' ? 'badge-success' : 'badge-warning')}>
              {activeProp.status === 'approved' ? 'Active' : activeProp.status}
            </span>
            <Link to={`${apiBase}/properties/${selected}?tab=rooms`} className="btn btn-outline btn-sm h-9">
              Rooms &amp; plans
            </Link>
            <Link
              to={`${apiBase}/properties/${selected}?tab=channel`}
              className={cx('btn btn-sm h-9', cm?.enabled ? 'btn-soft' : 'btn-outline')}
              title={cm?.enabled ? `Channel sync active (${cm.provider?.toUpperCase()})` : 'Connect channel manager'}
            >
              <Plug size={14} />
              {cm?.enabled ? `Channel: ${(cm.provider || 'mock').toUpperCase()}` : 'Channel manager'}
            </Link>
          </div>
        )}
      </div>

      {allProps.length > 0 && (
        <div className="card mb-4 flex flex-wrap items-center gap-3 p-3">
          <PropertySearchPicker
            apiBase={apiBase}
            props={allProps}
            selected={selected}
            activeProp={activeProp}
            onSelect={pickProperty}
          />
          <span className="hidden text-xs font-semibold text-muted sm:inline">
            {allProps.length} {allProps.length === 1 ? 'property' : 'properties'}
          </span>
        </div>
      )}

      {propsLoading && !props ? (
        <Skeleton className="h-72 w-full" />
      ) : !allProps.length ? (
        <div className="card">
          <EmptyState
            icon={Building2}
            title="No properties yet"
            text="Create a property and add room types before managing rates & inventory."
            action={<Button to={`${apiBase}/properties/new`}>Add property</Button>}
          />
        </div>
      ) : (
        <InventoryGrid apiBase={apiBase} propertyId={selected} />
      )}
    </div>
  );
}
