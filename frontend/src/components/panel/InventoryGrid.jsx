import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  ChevronLeft, ChevronRight, ChevronDown, ChevronUp, Calendar, Layers, Utensils, BedDouble,
  Search, RotateCcw, Lock, Ban, Check, Building2, Plug, X, Pencil, Download,
  PlayCircle, RefreshCw, Users, LayoutGrid, List, Info,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useApi, useDebounce, useOutside } from '../../hooks/useApi';
import { useSettings } from '../../context/SettingsContext';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { Button, Img, Skeleton, Alert, EmptyState, Badge } from '../ui';
import { isoDate, addDays, money, num, cx, timeAgo } from '../../lib/format';
import { CellEditModal, BulkUpdateModal, RestrictionsModal, StopSaleModal, EditPlanModal } from './InventoryModals';

const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MEAL_LABELS = {
  EP: 'Room Only',
  CP: 'With Breakfast',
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
  const dow = d.getUTCDay();
  const day = DAYS_SHORT[dow];
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mon = MONTHS_SHORT[d.getUTCMonth()];
  const isFirstOfMonth = d.getUTCDate() === 1;
  const isWeekend = dow === 0 || dow === 6;
  return { day, dd, mon, label: `${dd} ${mon}`, isWeekend, isFirstOfMonth, dow };
}

function formatReadableDate(iso) {
  const { dd, mon } = formatColDate(iso);
  return `${dd} ${mon} ${iso.slice(0, 4)}`;
}

/** Date header color: blue = weekend-price nights (Sat & Sun), orange = weekdays, green = month start */
function dateHeaderBg(col) {
  if (col.isFirstOfMonth) return 'bg-[#15803d] text-white';
  if (col.isWeekend) return 'bg-[#2541b2] text-white';
  return 'bg-[#c25914] text-white';
}

/** Availability status bucket matching Legend: Available (>=10), Limited (1-9), Stop Sell (0) */
function availabilityTone(avail, closed) {
  if (closed || avail <= 0) return 'stop';
  if (avail <= 9) return 'limited';
  return 'available';
}

function hasCellRestriction(c) {
  if (!c) return false;
  return Boolean(c.closed || (c.blocked || 0) > 0 || c.cta || c.ctd || (c.minStay || 1) > 1 || (c.maxStay || 0) > 0);
}

/**
 * Availability & Rates Calendar (Images 1–4 unified flow):
 * - Compact view (Image 2): each room row shows availability pill + selected plan dropdown + Edit Plan pencil + inline rate
 * - Expanded accordion view (Image 1 & 3): click chevron or "Expanded" toggle to reveal EP/CP/MAP/AP + Extra Person Charge rows
 * - Edit Plan Modal (Image 4): click any plan's pencil icon to toggle Start (Active) / Stopped & Extra Person Charge
 * - Real DB data + Channel Manager sync + Excel export + Bulk Update + Restrictions + Stop/Open Sell
 */
export function InventoryGrid({ apiBase, propertyId, property, onSynced }) {
  const { booking } = useSettings();
  const currency = booking?.currency || 'INR';
  const { vendor } = useAuth();
  // the server enforces this too; stock, stop sell and restrictions stay editable
  const canPrice = apiBase !== '/vendor' || vendor?.permissions?.canEditPricing !== false;
  const todayIso = isoDate(new Date());
  const [from, setFrom] = useState(todayIso);
  const days = 14;

  const { data, loading, error, reload } = useApi(
    () => api.get(`${apiBase}/properties/${propertyId}/inventory`, { from, days }),
    [propertyId, from],
    { enabled: Boolean(propertyId), live: 'inventory' },
  );
  const toast = useToast();

  // Filter & view toolbar state
  const [searchRoom, setSearchRoom] = useState('');
  const [roomFilter, setRoomFilter] = useState('all');
  const [mealFilter, setMealFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [expandAll, setExpandAll] = useState(false);
  const [expandedRooms, setExpandedRooms] = useState({});
  const [selectedPlanByRoom, setSelectedPlanByRoom] = useState({});

  // Reset per-property UI state when property changes
  useEffect(() => {
    setSearchRoom('');
    setRoomFilter('all');
    setMealFilter('all');
    setSourceFilter('all');
    setExpandedRooms({});
    setSelectedPlanByRoom({});
  }, [propertyId]);

  // Inline editor state: { roomTypeId, date, kind: 'plan' | 'extra', planCode?, isBasePlan?, value, original }
  const [inline, setInline] = useState(null);
  const [savingCell, setSavingCell] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Modals
  const [cellModal, setCellModal] = useState(null);
  const [editPlanModal, setEditPlanModal] = useState(null);
  const [bulkTab, setBulkTab] = useState(null); // 'rates' | 'plans' | 'clone' | null
  const [restrictionsOpen, setRestrictionsOpen] = useState(false);
  const [stopSaleAction, setStopSaleAction] = useState(null); // 'close' | 'open' | null

  const months = useMemo(() => monthOptions(), []);
  const activeMonth = from.slice(0, 7);
  const dates = useMemo(() => Array.from({ length: days }, (_, i) => isoDate(addDays(from, i))), [from]);

  const rows = useMemo(() => {
    if (!data) return [];
    const q = searchRoom.trim().toLowerCase();
    return data
      .filter((r) => (roomFilter === 'all' || r.roomType._id === roomFilter) && (!q || r.roomType.name.toLowerCase().includes(q)))
      .map((r) => {
        const plans = (r.roomType.ratePlans || []).filter(
          (p) => mealFilter === 'all' || p.mealPlan === mealFilter,
        );
        return { ...r, visiblePlans: plans };
      })
      .filter((r) => mealFilter === 'all' || r.visiblePlans.length > 0);
  }, [data, roomFilter, mealFilter, searchRoom]);

  if (!propertyId) {
    return (
      <div className="card">
        <EmptyState title="Select a property" text="Choose a property above to manage its rate & availability calendar." />
      </div>
    );
  }
  if (error) return <Alert tone="danger">{error.message}</Alert>;

  const saveInline = async () => {
    if (!inline || savingCell) return;
    const raw = inline.value.trim();
    const current = String(inline.original ?? '');
    if (raw === current) { setInline(null); return; }

    setSavingCell(true);
    try {
      if (inline.kind === 'extra') {
        const val = raw === '' ? null : Math.max(0, Number(raw));
        await api.put(`${apiBase}/properties/${propertyId}/inventory`, {
          roomTypeIds: [inline.roomTypeId],
          from: inline.date,
          to: inline.date,
          set: { extraPersonCharge: val },
        });
        toast.success(`Extra person charge updated for ${inline.date}`);
      } else if (inline.isBasePlan) {
        const val = raw === '' ? null : Math.max(0, Number(raw));
        await api.put(`${apiBase}/properties/${propertyId}/inventory`, {
          roomTypeIds: [inline.roomTypeId],
          from: inline.date,
          to: inline.date,
          set: { price: val },
          planPrices: { [inline.planCode]: null }, // typed or cleared, no older date price may override it
        });
        toast.success(`Rate updated for ${inline.date}`);
      } else {
        const val = raw === '' ? null : Math.max(0, Number(raw));
        await api.put(`${apiBase}/properties/${propertyId}/inventory`, {
          roomTypeIds: [inline.roomTypeId],
          from: inline.date,
          to: inline.date,
          planPrices: { [inline.planCode]: val },
        });
        toast.success(`Rate updated for ${inline.date}`);
      }
      setInline(null);
      reload();
      onSynced?.();
    } catch (e) {
      toast.error(e);
      setInline(null); // back to the saved value
    } finally {
      setSavingCell(false);
    }
  };

  const resetFilters = () => {
    setSearchRoom('');
    setRoomFilter('all');
    setMealFilter('all');
    setSourceFilter('all');
  };

  const handleMonthChange = (ym) => {
    if (!ym) return;
    const first = `${ym}-01`;
    setFrom(first < todayIso ? todayIso : first);
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const slug = (property?.name || 'inventory').toLowerCase().replace(/[^a-z0-9]+/g, '-');
      await api.download(
        `${apiBase}/properties/${propertyId}/inventory/export`,
        { from, days, roomTypeId: roomFilter, mealPlan: mealFilter },
        `lexatrip-inventory-${slug}-${from}.xlsx`,
      );
      toast.success('Excel calendar exported');
    } catch (e) {
      toast.error(e);
    } finally {
      setExporting(false);
    }
  };

  const toggleExpandRoom = (id) => {
    if (expandAll) {
      setExpandAll(false);
      const next = {};
      (data || []).forEach((r) => {
        if (r.roomType._id !== id) next[r.roomType._id] = true;
      });
      setExpandedRooms(next);
    } else {
      setExpandedRooms((prev) => ({ ...prev, [id]: !prev[id] }));
    }
  };

  const toggleExpandAll = () => {
    const next = !expandAll;
    setExpandAll(next);
    setExpandedRooms({});
  };

  const hasFilters = Boolean(searchRoom.trim() || roomFilter !== 'all' || mealFilter !== 'all' || sourceFilter !== 'all');

  return (
    <div className="space-y-4">
      {/* Top Action Header (Images 1 & 2) */}
      <div className="card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-ink">Availability &amp; Rates Calendar</h2>
            <p className="text-xs text-muted">
              Click any availability box for stock &amp; restrictions · Click any rate to edit inline · Click <Pencil size={11} className="inline" /> to toggle plan status or extra person charge
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" icon={Layers} disabled={!data?.length} onClick={() => setBulkTab('rates')}>
              Bulk Update
            </Button>
            <Button variant="outline" size="sm" icon={Ban} disabled={!data?.length} className="text-danger hover:border-danger" onClick={() => setStopSaleAction('close')}>
              Stop Sell
            </Button>
            <Button variant="outline" size="sm" icon={PlayCircle} disabled={!data?.length} className="text-success hover:border-success" onClick={() => setStopSaleAction('open')}>
              Open Sell
            </Button>
            <Button variant="outline" size="sm" icon={Lock} disabled={!data?.length} onClick={() => setRestrictionsOpen(true)}>
              Restrictions
            </Button>
            <Button variant="outline" size="sm" icon={Download} loading={exporting} disabled={!data?.length} onClick={handleExport}>
              Export (Excel)
            </Button>
          </div>
        </div>

        {/* Search & Filter Toolbar (Images 1, 2, 3) */}
        <div className="inv-toolbar grid items-center gap-2.5 border-t border-line pt-3 sm:grid-cols-2 lg:grid-cols-[1.2fr_1fr_1fr_0.9fr_auto_auto]">
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={searchRoom}
              onChange={(e) => setSearchRoom(e.target.value)}
              placeholder="Search Room Name"
              className="input h-10 !pl-9 !pr-8 text-sm"
            />
            {searchRoom && (
              <button
                type="button"
                aria-label="Clear room search"
                onClick={() => setSearchRoom('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="relative">
            <BedDouble size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <select
              aria-label="Select Rooms"
              className="input h-10 !pl-9 text-sm font-semibold"
              value={roomFilter}
              onChange={(e) => setRoomFilter(e.target.value)}
            >
              <option value="all">All Room Types ({data?.length || 0})</option>
              {(data || []).map((r) => (
                <option key={r.roomType._id} value={r.roomType._id}>{r.roomType.name}</option>
              ))}
            </select>
          </div>

          <div className="relative">
            <Utensils size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <select
              aria-label="Select Plan"
              className="input h-10 !pl-9 text-sm font-semibold"
              value={mealFilter}
              onChange={(e) => setMealFilter(e.target.value)}
            >
              <option value="all">All Plans (EP/CP/MAP/AP)</option>
              <option value="EP">EP (Room Only)</option>
              <option value="CP">CP (With Breakfast)</option>
              <option value="MAP">MAP (Breakfast + Dinner)</option>
              <option value="AP">AP (All Meals)</option>
            </select>
          </div>

          <select
            aria-label="Select Source"
            className="input h-10 text-sm font-semibold"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            title="Highlight or filter cells updated from a specific source"
          >
            <option value="all">All Sources</option>
            <option value="vendor">Direct (Vendor)</option>
            <option value="channel">Channel Manager</option>
            <option value="admin">Admin</option>
            <option value="system">Default</option>
          </select>

          <div className="inline-flex h-10 items-center rounded-brand border border-line bg-surface px-1">
            <button
              type="button"
              onClick={() => setFrom(isoDate(addDays(from, -7)))}
              title="Previous 7 days"
              className="grid h-8 w-8 place-items-center rounded-lg text-ink transition hover:bg-card"
            >
              <ChevronLeft size={15} />
            </button>
            <select
              aria-label="Jump to month"
              value={months.some((m) => m.value === activeMonth) ? activeMonth : ''}
              onChange={(e) => handleMonthChange(e.target.value)}
              className="cursor-pointer bg-transparent px-1.5 text-xs font-extrabold text-ink outline-none"
            >
              {!months.some((m) => m.value === activeMonth) && (
                <option value="">{formatColDate(from).mon} {from.slice(0, 4)}</option>
              )}
              {months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
            <button
              type="button"
              onClick={() => setFrom(isoDate(addDays(from, 7)))}
              title="Next 7 days"
              className="grid h-8 w-8 place-items-center rounded-lg text-ink transition hover:bg-card"
            >
              <ChevronRight size={15} />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {from !== todayIso && (
              <Button variant="outline" size="sm" className="h-10" onClick={() => setFrom(todayIso)}>Today</Button>
            )}
            <button
              type="button"
              onClick={toggleExpandAll}
              title={expandAll ? 'Switch to Compact View (1 row per room)' : 'Expand all rooms & meal plans'}
              className={cx(
                'inline-flex h-10 items-center gap-1.5 rounded-brand border px-3 text-xs font-extrabold transition',
                expandAll ? 'border-primary bg-primary-soft text-primary' : 'border-line bg-card text-ink hover:bg-surface',
              )}
            >
              {expandAll ? <List size={15} /> : <LayoutGrid size={15} />}
              {expandAll ? 'Expanded' : 'Compact'}
            </button>
            {hasFilters && (
              <Button type="button" variant="ghost" size="sm" icon={RotateCcw} className="h-10" onClick={resetFilters}>
                Reset
              </Button>
            )}
          </div>
        </div>
      </div>

      {!canPrice && <Alert tone="warning">Price changes are turned off for your account. You can still update availability, stop sell and restrictions.</Alert>}

      {/* Main Calendar Table */}
      <div className="card overflow-hidden">
        {loading && !data ? (
          <Skeleton className="m-4 h-72" />
        ) : !rows.length ? (
          <EmptyState
            icon={BedDouble}
            title={data?.length ? 'No matching rooms or meal plans' : 'No active rooms yet'}
            text={data?.length ? 'Try clearing your room search or plan filter.' : 'Create room types and rate plans in Properties before managing inventory and rates.'}
            action={data?.length
              ? <Button variant="outline" onClick={resetFilters}>Reset filters</Button>
              : <Button to={`${apiBase}/properties/${propertyId}?tab=rooms`}>Add room types</Button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="inv-grid w-full min-w-[1220px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-line bg-surface">
                  {/* Dark Navy Date Picker Cell (Image 2 & 3) */}
                  <th className="sticky left-0 z-20 w-[300px] min-w-[290px] border-r border-line bg-secondary p-2 text-left text-white">
                    <div className="flex items-center justify-between gap-1.5">
                      <button
                        type="button"
                        aria-label="Previous 14 days"
                        onClick={() => setFrom(isoDate(addDays(from, -days)))}
                        className="grid h-8 w-8 flex-none place-items-center rounded-lg text-white/80 transition hover:bg-white/10 hover:text-white"
                      >
                        <ChevronLeft size={16} />
                      </button>

                      <label className="relative flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg px-2 py-1.5 text-sm font-extrabold text-white transition hover:bg-white/10">
                        <span>{formatReadableDate(from)}</span>
                        <Calendar size={15} className="text-white/80" />
                        <input
                          type="date"
                          aria-label="Pick start date"
                          value={from}
                          onChange={(e) => e.target.value && setFrom(e.target.value)}
                          className="absolute inset-0 cursor-pointer opacity-0"
                        />
                      </label>

                      <button
                        type="button"
                        aria-label="Next 14 days"
                        onClick={() => setFrom(isoDate(addDays(from, days)))}
                        className="grid h-8 w-8 flex-none place-items-center rounded-lg text-white/80 transition hover:bg-white/10 hover:text-white"
                      >
                        <ChevronRight size={16} />
                      </button>
                    </div>
                  </th>

                  {/* 14 Color-Coded Day Columns */}
                  {dates.map((d) => {
                    const col = formatColDate(d);
                    return (
                      <th
                        key={d}
                        className={cx(
                          'min-w-[66px] border-r border-white/20 px-1.5 py-2 text-center last:border-r-0',
                          dateHeaderBg(col),
                        )}
                      >
                        <span className="block text-[10px] font-semibold uppercase tracking-wide opacity-90">{col.day}</span>
                        <span className="block text-sm font-extrabold leading-tight">{col.dd}</span>
                        <span className="block text-[10px] font-bold opacity-90">{col.mon}</span>
                      </th>
                    );
                  })}
                </tr>
              </thead>

              <tbody>
                {rows.map((row) => {
                  const rt = row.roomType;
                  const plans = row.visiblePlans;
                  const isExpanded = expandAll || Boolean(expandedRooms[rt._id]);

                  // Pick active compact plan: user per-room choice → mealFilter match → first active plan
                  const pickedCode = selectedPlanByRoom[rt._id];
                  const compactPlan =
                    plans.find((p) => p.code === pickedCode) ||
                    (mealFilter !== 'all' && plans.find((p) => p.mealPlan === mealFilter)) ||
                    plans.find((p) => p.isActive !== false) ||
                    plans[0];

                  return (
                    <RoomRowGroup
                      key={rt._id}
                      roomType={rt}
                      plans={plans}
                      compactPlan={compactPlan}
                      isExpanded={isExpanded}
                      onToggleExpand={() => toggleExpandRoom(rt._id)}
                      onSelectCompactPlan={(code) => setSelectedPlanByRoom((prev) => ({ ...prev, [rt._id]: code }))}
                      cells={row.cells}
                      dates={dates}
                      currency={currency}
                      canPrice={canPrice}
                      sourceFilter={sourceFilter}
                      inline={inline}
                      savingCell={savingCell}
                      onStartInline={setInline}
                      onChangeInline={(val) => setInline((prev) => (prev ? { ...prev, value: val } : null))}
                      onCommitInline={saveInline}
                      onCancelInline={() => setInline(null)}
                      onOpenCell={(d, cell) => setCellModal({ roomType: rt, date: d, cell })}
                      onEditPlan={(plan) => setEditPlanModal({ roomType: rt, plan })}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Status Legend Strip (Images 2 & 3) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-brand border border-line bg-card px-4 py-2.5 text-xs text-muted">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
            <span className="h-3.5 w-3.5 rounded border border-success/40 bg-success/15" />
            Available (&ge; 10)
          </span>
          <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
            <span className="h-3.5 w-3.5 rounded border border-warning/50 bg-warning/20" />
            Limited (1 – 9)
          </span>
          <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
            <span className="h-3.5 w-3.5 rounded border border-danger/40 bg-danger/15" />
            Stop Sell (0)
          </span>
          <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
            <span className="relative h-3.5 w-3.5 overflow-hidden rounded border border-warning/60 bg-warning/20">
              <span className="absolute right-0 top-0 h-0 w-0 border-l-[7px] border-t-[7px] border-l-transparent border-t-amber-600" />
            </span>
            Closed / Blocked / Restricted
          </span>
        </div>
        <p className="inline-flex items-center gap-1.5 text-[11px] font-medium">
          <Info size={13} className="text-primary" />
          Rates are in {currency} per room per night · Click availability for stock/restrictions · Click price to edit inline
        </p>
      </div>

      {/* Bottom 4 Feature / Quick-Action Cards (existing business logic preserved) */}
      <div className="inv-help grid gap-4 pt-1 sm:grid-cols-2 xl:grid-cols-4">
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
            { label: 'Block Sales for Selected Dates', onClick: () => (data?.length ? setStopSaleAction('close') : toast.info('Add at least one active room type first')) },
            { label: 'Room Category Wise Stop Sale', onClick: () => (data?.length ? setStopSaleAction('close') : toast.info('Add at least one active room type first')) },
            { label: 'Full Property Stop Sale', onClick: () => (data?.length ? setStopSaleAction('close') : toast.info('Add at least one active room type first')) },
            { label: 'Re-open Anytime', onClick: () => (data?.length ? setStopSaleAction('open') : toast.info('Add at least one active room type first')) },
          ]}
          onAction={() => (data?.length ? setStopSaleAction('close') : toast.info('Add at least one active room type first'))}
          actionLabel="Stop Sale Control"
        />
      </div>

      {/* Modals */}
      <CellEditModal
        canPrice={canPrice}
        key={cellModal ? `${cellModal.roomType._id}-${cellModal.date}` : 'closed'}
        state={cellModal}
        apiBase={apiBase}
        propertyId={propertyId}
        onClose={() => setCellModal(null)}
        onSaved={() => { setCellModal(null); reload(); onSynced?.(); }}
      />

      <EditPlanModal
        canPrice={canPrice}
        key={editPlanModal ? `${editPlanModal.roomType._id}-${editPlanModal.plan.code}` : 'plan-closed'}
        state={editPlanModal}
        apiBase={apiBase}
        propertyId={propertyId}
        onClose={() => setEditPlanModal(null)}
        onSaved={() => { setEditPlanModal(null); reload(); onSynced?.(); }}
      />

      {bulkTab && (
        <BulkUpdateModal
          canPrice={canPrice}
          open
          initialTab={bulkTab}
          rooms={data || []}
          defaultRoomIds={roomFilter !== 'all' ? [roomFilter] : undefined}
          defaultFrom={from < todayIso ? todayIso : from}
          apiBase={apiBase}
          propertyId={propertyId}
          onClose={() => setBulkTab(null)}
          onSaved={() => { setBulkTab(null); reload(); onSynced?.(); }}
        />
      )}

      {restrictionsOpen && (
        <RestrictionsModal
          open
          rooms={data || []}
          defaultRoomIds={roomFilter !== 'all' ? [roomFilter] : undefined}
          defaultFrom={from < todayIso ? todayIso : from}
          apiBase={apiBase}
          propertyId={propertyId}
          onClose={() => setRestrictionsOpen(false)}
          onSaved={() => { setRestrictionsOpen(false); reload(); onSynced?.(); }}
        />
      )}

      {stopSaleAction && (
        <StopSaleModal
          open
          initialAction={stopSaleAction}
          rooms={data || []}
          defaultRoomIds={roomFilter !== 'all' ? [roomFilter] : undefined}
          defaultFrom={from < todayIso ? todayIso : from}
          apiBase={apiBase}
          propertyId={propertyId}
          onClose={() => setStopSaleAction(null)}
          onSaved={() => { setStopSaleAction(null); reload(); onSynced?.(); }}
        />
      )}
    </div>
  );
}

function RoomRowGroup({
  roomType: rt,
  plans,
  compactPlan,
  isExpanded,
  onToggleExpand,
  onSelectCompactPlan,
  cells,
  dates,
  currency,
  canPrice,
  sourceFilter,
  inline,
  savingCell,
  onStartInline,
  onChangeInline,
  onCommitInline,
  onCancelInline,
  onOpenCell,
  onEditPlan,
}) {
  const cellMap = useMemo(() => new Map(cells.map((c) => [c.date, c])), [cells]);
  const todayIso = isoDate(new Date()); // past nights are read-only

  const computePlanRate = (c, plan) => {
    const isBasePlan = (plan.mealPlan || 'EP') === 'EP' && (plan.priceAdjustment || 0) === 0;
    const hasPlanOverride = c?.planPrices?.[plan.code] !== undefined && c?.planPrices?.[plan.code] !== null;
    const baseVal = c?.effectiveBasePrice ?? rt.basePrice ?? 0;
    const val = hasPlanOverride ? Number(c.planPrices[plan.code]) : Math.max(0, baseVal + (plan.priceAdjustment || 0));
    const hasBaseOverride = isBasePlan && c?.price !== null && c?.price !== undefined;
    return { val, isBasePlan, isOverridden: hasPlanOverride || hasBaseOverride };
  };

  const renderAvailabilityButton = (d, c, compact = false) => {
    const avail = c ? c.available : rt.totalRooms;
    const closed = Boolean(c?.closed);
    const tone = availabilityTone(avail, closed);
    const restricted = hasCellRestriction(c);
    const sourceMatch = sourceFilter === 'all' || (c?.source || 'system') === sourceFilter;
    const tags = [
      c?.minStay > 1 && `Min ${c.minStay}`,
      c?.maxStay > 0 && `Max ${c.maxStay}`,
      c?.cta && 'CTA',
      c?.ctd && 'CTD',
    ].filter(Boolean);

    return (
      <button
        type="button"
        disabled={d < todayIso}
        onClick={() => onOpenCell(d, c)}
        title={d < todayIso ? 'Past date — read only' : c
          ? `Total ${c.total} · Booked ${c.booked} · Blocked ${c.blocked}${closed ? ' · STOP SALE' : ''}${tags.length ? ` · ${tags.join(', ')}` : ''} · Source: ${c.source || 'system'}`
          : 'Click to edit stock & restrictions'}
        className={cx(
          'relative flex w-full items-center justify-center overflow-hidden rounded-md border text-center transition hover:ring-2 hover:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:ring-0',
          compact ? 'h-7 px-1' : 'h-8 px-1',
          tone === 'stop'
            ? 'border-danger/35 bg-danger/15 text-danger'
            : tone === 'limited'
              ? 'border-warning/40 bg-warning/20 text-amber-800'
              : 'border-success/35 bg-success/15 text-success',
          !sourceMatch && 'opacity-35',
        )}
      >
        <span className="text-xs font-extrabold tabular-nums">
          {closed ? 0 : avail}
        </span>
        {restricted && (
          <span
            aria-hidden
            className="pointer-events-none absolute right-0 top-0 h-0 w-0 border-l-[8px] border-t-[8px] border-l-transparent border-t-amber-600"
          />
        )}
      </button>
    );
  };

  const renderRateCell = (d, c, plan, compact = false) => {
    const { val, isBasePlan, isOverridden } = computePlanRate(c, plan);
    const closed = Boolean(c?.closed);
    const editing = inline?.kind === 'plan' && inline?.roomTypeId === rt._id && inline?.date === d && inline?.planCode === plan.code;
    const sourceMatch = sourceFilter === 'all' || (c?.source || 'system') === sourceFilter;
    const planStopped = plan.isActive === false;

    if (editing) {
      return (
        <input
          autoFocus
          type="number"
          min={1}
          disabled={savingCell}
          value={inline.value}
          onChange={(e) => onChangeInline(e.target.value)}
          onBlur={onCommitInline}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') onCancelInline();
          }}
          className={cx(
            'w-full rounded-md border-2 border-primary bg-card px-1 text-center text-xs font-extrabold text-ink outline-none tabular-nums',
            compact ? 'h-7' : 'h-8',
          )}
        />
      );
    }

    return (
      <button
        type="button"
        disabled={!canPrice || d < todayIso}
        onClick={() => onStartInline({
          kind: 'plan',
          roomTypeId: rt._id,
          date: d,
          planCode: plan.code,
          isBasePlan,
          value: String(Math.round(val)),
          original: Math.round(val),
        })}
        title={d < todayIso ? 'Past date — read only' : !canPrice ? 'Price changes are turned off for your account' : closed ? 'Stop Sell active — click to edit rate' : `${plan.code} · Click to edit rate`}
        className={cx(
          'relative flex w-full items-center justify-center rounded-md border px-1 text-xs font-bold tabular-nums transition hover:border-primary hover:bg-primary-soft/35',
          d < todayIso && 'pointer-events-none opacity-40',
          compact ? 'h-7' : 'h-8',
          planStopped
            ? 'border-line bg-surface text-muted line-through opacity-65'
            : closed
              ? 'border-danger/30 bg-danger/5 text-muted line-through'
              : isOverridden
                ? 'border-primary/50 bg-primary-soft/30 text-primary'
                : 'border-line bg-card text-ink',
          !sourceMatch && 'opacity-35',
        )}
      >
        {num(Math.round(val))}
      </button>
    );
  };

  // ────────── COMPACT MODE (Image 2) ──────────
  if (!isExpanded && compactPlan) {
    return (
      <tr className="border-b border-line bg-card transition hover:bg-surface/40">
        <td className="sticky left-0 z-10 border-r border-line bg-card px-3 py-2.5 align-middle">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onToggleExpand}
              className="flex min-w-0 flex-1 items-center gap-2.5 text-left group"
              title="Expand to view all meal plans & Extra Person Charge"
            >
              <span className="grid h-6 w-6 flex-none place-items-center rounded-md border border-line bg-surface text-muted group-hover:border-primary group-hover:text-primary">
                <ChevronDown size={14} />
              </span>
              {rt.image ? (
                <Img src={rt.image} alt={rt.name} className="inv-thumb h-9 w-11 flex-none rounded-md object-cover" />
              ) : (
                <span className="inv-thumb grid h-9 w-11 flex-none place-items-center rounded-md bg-surface text-muted">
                  <BedDouble size={16} />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-extrabold text-ink group-hover:text-primary">{rt.name}</p>
                <p className="truncate text-[11px] font-medium text-muted">
                  Total: {rt.totalRooms} · Max {rt.maxAdults} Adults
                </p>
              </div>
            </button>

            <div className="flex flex-none items-center gap-1">
              <select
                aria-label={`Selected plan for ${rt.name}`}
                value={compactPlan.code}
                onChange={(e) => onSelectCompactPlan(e.target.value)}
                className="h-7 cursor-pointer rounded-md border border-line bg-surface px-1.5 text-xs font-extrabold text-ink outline-none focus:border-primary"
              >
                {plans.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.mealPlan}{plans.filter((x) => x.mealPlan === p.mealPlan).length > 1 ? ` (${p.code})` : ''}{p.isActive === false ? ' · Off' : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => onEditPlan(compactPlan)}
                title={`Edit ${compactPlan.mealPlan} plan status & extra person charge`}
                className="grid h-7 w-7 place-items-center rounded-md border border-line bg-card text-muted transition hover:border-primary hover:bg-primary-soft/40 hover:text-primary"
              >
                <Pencil size={13} />
              </button>
            </div>
          </div>
        </td>

        {dates.map((d) => {
          const c = cellMap.get(d);
          const col = formatColDate(d);
          return (
            <td
              key={d}
              className={cx(
                'border-r border-line/60 px-1 py-1.5 text-center last:border-r-0',
                col.isWeekend && 'bg-primary-soft/[0.18]',
              )}
            >
              <div className="space-y-1">
                {renderAvailabilityButton(d, c, true)}
                {renderRateCell(d, c, compactPlan, true)}
              </div>
            </td>
          );
        })}
      </tr>
    );
  }

  // ────────── EXPANDED MODE (Images 1 & 3) ──────────
  const defaultExtra = compactPlan?.extraPersonCharge ?? rt.extraAdultCharge ?? 0;

  return (
    <>
      {/* Parent Room Availability Row */}
      <tr className="border-t-2 border-t-line border-b border-line/70 bg-surface/65">
        <td className="sticky left-0 z-10 border-r border-line bg-surface/95 px-3 py-2.5 align-middle">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onToggleExpand}
              className="flex min-w-0 flex-1 items-center gap-2.5 text-left group"
              title="Collapse room plans"
            >
              <span className="grid h-6 w-6 flex-none place-items-center rounded-md border border-primary/40 bg-primary-soft text-primary">
                <ChevronUp size={14} />
              </span>
              {rt.image ? (
                <Img src={rt.image} alt={rt.name} className="inv-thumb h-9 w-11 flex-none rounded-md object-cover" />
              ) : (
                <span className="inv-thumb grid h-9 w-11 flex-none place-items-center rounded-md bg-card text-muted">
                  <BedDouble size={16} />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-extrabold text-ink">{rt.name}</p>
                <p className="truncate text-[11px] font-semibold text-muted">
                  Total Rooms: {rt.totalRooms} · Max {rt.maxAdults} Adults{rt.maxChildren > 0 ? `, ${rt.maxChildren} Child` : ''}
                </p>
              </div>
            </button>
            {rt.channelRoomId && (
              <Badge tone="neutral" className="text-[10px]">{rt.channelRoomId}</Badge>
            )}
          </div>
        </td>

        {dates.map((d) => {
          const c = cellMap.get(d);
          const col = formatColDate(d);
          return (
            <td
              key={d}
              className={cx(
                'border-r border-line/60 px-1 py-1.5 text-center last:border-r-0',
                col.isWeekend && 'bg-primary-soft/[0.22]',
              )}
            >
              {renderAvailabilityButton(d, c, false)}
            </td>
          );
        })}
      </tr>

      {/* Expanded Meal Plan Rows (EP / CP / MAP / AP) */}
      {plans.map((plan) => {
        const mealDesc = MEAL_LABELS[plan.mealPlan] || plan.name;
        const planStopped = plan.isActive === false;
        return (
          <tr key={`${rt._id}-${plan.code}`} className="border-b border-line/60 bg-card hover:bg-surface/35">
            <td className="sticky left-0 z-10 border-r border-line bg-card py-1.5 pl-9 pr-3 align-middle">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className={cx('rounded px-1.5 py-0.5 text-[10px] font-extrabold', planStopped ? 'bg-danger/10 text-danger' : 'bg-secondary/10 text-secondary')}>
                      {plan.mealPlan || 'EP'}
                    </span>
                    <span className={cx('truncate text-xs font-bold', planStopped ? 'text-muted line-through' : 'text-ink')}>
                      {mealDesc}
                    </span>
                    {planStopped && <span className="rounded bg-danger/10 px-1.5 py-0.5 text-[9px] font-extrabold uppercase text-danger">Stopped</span>}
                  </div>
                  {plans.filter((x) => x.mealPlan === plan.mealPlan).length > 1 && (
                    <p className="mt-0.5 text-[10px] font-medium text-muted">
                      {plan.code}{!plan.refundable ? ' · Non-ref' : ''}
                    </p>
                  )}
                </div>

                <div className="flex flex-none items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onEditPlan(plan)}
                    title={`Edit ${plan.mealPlan} plan status & extra person charge`}
                    className="grid h-7 w-7 place-items-center rounded-md border border-line bg-card text-muted transition hover:border-primary hover:bg-primary-soft/40 hover:text-primary"
                  >
                    <Pencil size={13} />
                  </button>
                  <span className="rounded-md border border-line bg-surface px-2 py-1 text-[11px] font-extrabold text-muted">
                    {currency}
                  </span>
                </div>
              </div>
            </td>

            {dates.map((d) => {
              const c = cellMap.get(d);
              const col = formatColDate(d);
              return (
                <td
                  key={d}
                  className={cx(
                    'border-r border-line/60 px-1 py-1 text-center last:border-r-0',
                    col.isWeekend && 'bg-primary-soft/[0.15]',
                  )}
                >
                  {renderRateCell(d, c, plan, false)}
                </td>
              );
            })}
          </tr>
        );
      })}

      {/* Extra Person Charge Row (Image 3) */}
      <tr className="border-b border-line bg-surface/35">
        <td className="sticky left-0 z-10 border-r border-line bg-card py-1.5 pl-9 pr-3 align-middle">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Users size={14} className="flex-none text-primary" />
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-ink">Extra Person Charge</p>
                <p className="text-[10px] text-muted">{compactPlan?.code} plan · {money(defaultExtra)}/night</p>
              </div>
            </div>

            <div className="flex flex-none items-center gap-1.5">
              {compactPlan && (
                <button
                  type="button"
                  onClick={() => onEditPlan(compactPlan)}
                  title={`Edit ${compactPlan.code} plan's Extra Person Charge`}
                  className="grid h-7 w-7 place-items-center rounded-md border border-line bg-card text-muted transition hover:border-primary hover:bg-primary-soft/40 hover:text-primary"
                >
                  <Pencil size={13} />
                </button>
              )}
              <span className="rounded-md border border-line bg-surface px-2 py-1 text-[11px] font-extrabold text-muted">
                {currency}
              </span>
            </div>
          </div>
        </td>

        {dates.map((d) => {
          const c = cellMap.get(d);
          const col = formatColDate(d);
          const hasOverride = c?.extraPersonCharge !== null && c?.extraPersonCharge !== undefined;
          const val = hasOverride ? Number(c.extraPersonCharge) : Number(defaultExtra);
          const editing = inline?.kind === 'extra' && inline?.roomTypeId === rt._id && inline?.date === d;

          return (
            <td
              key={d}
              className={cx(
                'border-r border-line/60 px-1 py-1 text-center last:border-r-0',
                col.isWeekend && 'bg-primary-soft/[0.15]',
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
                  disabled={!canPrice || d < todayIso}
                  onClick={() => onStartInline({
                    kind: 'extra',
                    roomTypeId: rt._id,
                    date: d,
                    value: String(Math.round(val)),
                    original: Math.round(val),
                  })}
                  title={canPrice ? 'Click to override extra person charge for this date' : 'Price changes are turned off for your account'}
                  className={cx(
                    'flex h-8 w-full items-center justify-center rounded-md border px-1 text-xs font-bold tabular-nums transition hover:border-primary hover:bg-primary-soft/35',
                    d < todayIso && 'pointer-events-none opacity-40',
                    hasOverride
                      ? 'border-primary/50 bg-primary-soft/30 text-primary'
                      : 'border-line bg-card text-ink',
                  )}
                >
                  {num(Math.round(val))}
                </button>
              )}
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
      const hay = [p.name, p.address?.city?.name, p.address?.area, p.vendor?.businessName, p.channelManager?.hotelCode, p.status]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(term);
    });
    if (!remote?.length) return local;
    const seen = new Set(local.map((p) => p._id));
    return [...local, ...remote.filter((p) => !seen.has(p._id) && p.source !== 'api')];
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
                placeholder={apiBase === '/admin' ? 'Search hotel by name, city, hotel code or vendor…' : 'Search your property by name, city or hotel code…'}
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

/** Property picker + Availability & Rates Calendar (used by vendor & admin inventory pages) */
export function InventoryPage({ apiBase }) {
  const [sp, setSp] = useSearchParams();
  const toast = useToast();
  const [syncing, setSyncing] = useState(false);
  const { data: props, loading: propsLoading, reload: reloadProps } = useApi(
    () => api.get(`${apiBase}/properties`, { limit: 200 }),
    [],
  );
  const pid = sp.get('property') || '';
  const needDirect = Boolean(pid && props && !props.some((p) => p._id === pid));
  const { data: directProp, reload: reloadDirect } = useApi(
    () => api.get(`${apiBase}/properties/${pid}`),
    [apiBase, pid],
    { enabled: needDirect },
  );

  const allProps = useMemo(() => {
    if (!props) return [];
    const own = props.filter((p) => p.source !== 'api'); // API hotels have no inventory here
    if (directProp && directProp.source !== 'api' && !own.some((p) => p._id === directProp._id)) return [directProp, ...own];
    return own;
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

  const triggerChannelSync = async () => {
    if (!selected || syncing) return;
    setSyncing(true);
    try {
      const r = await api.post(`${apiBase}/properties/${selected}/channel-manager/sync`);
      toast.success(r.message || 'Channel sync completed');
      reloadProps();
      if (needDirect) reloadDirect();
    } catch (e) {
      toast.error(e);
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div>
      {/* Property Header & Channel Manager Integration Bar (Image 1) */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="grid h-12 w-12 flex-none place-items-center rounded-2xl bg-primary-soft text-primary">
            <Calendar size={24} />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-extrabold leading-tight">
                {activeProp ? activeProp.name : 'Availability & Rates Calendar'}
              </h1>
              {activeProp && (
                <span className={cx('badge', activeProp.status === 'approved' ? 'badge-success' : 'badge-warning')}>
                  {activeProp.status === 'approved' ? 'Verified Partner' : activeProp.status}
                </span>
              )}
            </div>
            <p className="text-sm text-muted">
              {activeProp ? (
                <>
                  Hotel ID: <span className="font-mono font-semibold text-ink">{cm?.hotelCode || activeProp._id.slice(-8).toUpperCase()}</span>
                  {activeProp.address?.city?.name && <> · {activeProp.address.city.name}</>}
                  {apiBase === '/admin' && activeProp.vendor?.businessName && (
                    <> · Vendor: <Link to={`/admin/vendors/${activeProp.vendor._id}`} className="font-bold text-primary hover:underline">{activeProp.vendor.businessName}</Link></>
                  )}
                </>
              ) : 'Manage room rates, inventory, meal plans and channel manager sync.'}
            </p>
          </div>
        </div>

        {activeProp && (
          <div className="flex flex-wrap items-center gap-2">
            <Link to={`${apiBase}/properties/${selected}?tab=rooms`} className="btn btn-outline btn-sm h-9">
              Rooms &amp; plans
            </Link>
            <Link to={`${apiBase}/properties/${selected}?tab=pricing`} className="btn btn-outline btn-sm h-9">
              Pricing rules
            </Link>
            <Link
              to={`${apiBase}/properties/${selected}?tab=channel`}
              className={cx('btn btn-sm h-9', cm?.enabled ? 'btn-soft' : 'btn-outline')}
              title={cm?.enabled ? `Channel sync active (${(cm.provider || 'mock').toUpperCase()})` : 'Connect channel manager'}
            >
              <Plug size={14} />
              {cm?.enabled ? `Channel: ${(cm.provider || 'mock').toUpperCase()}` : 'Channel manager'}
            </Link>
            {cm?.enabled && (
              <Button
                size="sm"
                variant="outline"
                icon={RefreshCw}
                loading={syncing}
                onClick={triggerChannelSync}
                className="h-9"
                title={cm.lastSyncAt ? `Last synced ${timeAgo(cm.lastSyncAt)} (${cm.lastSyncStatus || 'ok'})` : 'Push 90-day rates & inventory to channel manager'}
              >
                Sync Now
              </Button>
            )}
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
          {cm?.enabled && cm.lastSyncAt && (
            <span className="text-xs font-medium text-muted">
              Last channel sync: <b className="text-ink">{timeAgo(cm.lastSyncAt)}</b> ({cm.lastSyncStatus || 'ok'})
            </span>
          )}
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
        <InventoryGrid
          apiBase={apiBase}
          propertyId={selected}
          property={activeProp}
          onSynced={() => { reloadProps(); if (needDirect) reloadDirect(); }}
        />
      )}
    </div>
  );
}
