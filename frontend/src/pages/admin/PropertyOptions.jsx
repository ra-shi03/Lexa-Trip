import { useSearchParams } from 'react-router';
import { ResourcePage } from '../../components/panel/ResourcePage';
import { VendorRequestList } from '../../components/panel/VendorRequests';
import { StatusBadge, Badge, Tabs } from '../../components/ui';
import { DynIcon } from '../../components/stay/StayComponents';
import { useApi } from '../../hooks/useApi';
import { api } from '../../lib/api';
import { titleCase } from '../../lib/format';

/**
 * Admin → Property setup: one screen each for amenities, room features, house rules and search tags,
 * with that kind's vendor requests on a second tab.
 */
const active = (r) => <StatusBadge status={r.isActive ? 'active' : 'closed'} />;
const NOTE = 'Vendors can pick these in the property editor. Their requests for new ones are on the second tab.';

function OptionScreen({ kind, listLabel, ...resource }) {
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') === 'requests' ? 'requests' : 'list';
  const { data: waiting, meta, reload } = useApi(() => api.get('/admin/requests', { kind, status: 'pending', limit: 1 }), [kind]);
  const count = waiting ? meta?.pending : undefined;
  const tabs = <Tabs className="mb-4" value={tab} onChange={(t) => setSp(t === 'requests' ? { tab: t } : {})} tabs={[{ value: 'list', label: listLabel }, { value: 'requests', label: 'Vendor requests', count }]} />;
  return <ResourcePage key={kind} subtitle={NOTE} {...resource} above={tabs} replace={tab === 'requests' ? <VendorRequestList key={kind} kind={kind} onDecided={reload} /> : undefined} />;
}

function AmenityScreen({ kind, offeredFor, ...rest }) {
  return (
    <OptionScreen
      {...rest}
      kind={kind}
      endpoint="/admin/amenities"
      params={{ offeredFor }}
      defaults={{ isActive: true, isFilterable: offeredFor === 'property', group: offeredFor === 'room' ? 'room' : 'general', scope: offeredFor, icon: 'check' }}
      columns={[
        { key: 'name', label: 'Name', render: (r) => <span className="flex flex-wrap items-center gap-2 font-semibold"><DynIcon name={r.icon} />{r.name}{(!r.scope || r.scope === 'all') && <Badge>Property and rooms</Badge>}</span> },
        { key: 'group', label: 'Group', render: (r) => titleCase(r.group) },
        { key: 'isFilterable', label: 'Search filter', render: (r) => (r.isFilterable ? 'Yes' : 'No') },
        { key: 'isActive', label: 'Status', render: active },
      ]}
      transformIn={(r) => ({ ...r, scope: r.scope || 'all' })}
      fields={[
        { name: 'name', label: 'Name', required: true }, { name: 'icon', label: 'Icon', type: 'icon' },
        { name: 'scope', label: 'Offered for', type: 'select', options: [{ value: 'all', label: 'Property and rooms' }, { value: 'property', label: 'Property only' }, { value: 'room', label: 'Rooms only' }] },
        { name: 'group', label: 'Group', type: 'select', options: ['general', 'room', 'food', 'wellness', 'business', 'family', 'accessibility', 'safety'] },
        { name: 'slug', label: 'Slug' }, { name: 'isFilterable', label: 'Show as search filter', type: 'toggle' }, { name: 'isActive', label: 'Active', type: 'toggle' },
      ]}
    />
  );
}

function ListScreen({ kind, ...rest }) {
  return (
    <OptionScreen
      {...rest}
      kind={kind}
      endpoint="/admin/catalog-options"
      params={{ kind }}
      defaults={{ kind, isActive: true }}
      columns={[{ key: 'name', label: 'Name', render: (r) => <span className="font-semibold">{r.name}</span> }, { key: 'isActive', label: 'Status', render: active }]}
      fields={[{ name: 'name', label: 'Name', required: true, full: true }, { name: 'isActive', label: 'Offer to vendors', type: 'toggle', full: true }]}
    />
  );
}

export const Amenities = () => <AmenityScreen key="amenity" title="Amenities" listLabel="All amenities" kind="amenity" offeredFor="property" />;
export const RoomFeatures = () => <AmenityScreen key="room_feature" title="Room features" listLabel="All room features" kind="room_feature" offeredFor="room" />;
export const HouseRules = () => <ListScreen key="house_rule" title="House rules" listLabel="All house rules" kind="house_rule" />;
export const SearchTags = () => <ListScreen key="tag" title="Search tags" listLabel="All search tags" kind="tag" />;
