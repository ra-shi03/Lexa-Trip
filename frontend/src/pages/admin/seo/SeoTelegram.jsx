import { useState } from 'react';
import { Link } from 'react-router';
import { Send, RotateCcw, Trash2, Eye, Radio, X, Pencil } from 'lucide-react';
import { PageHeader, Button, DataTable, Badge, ErrorState, Tabs, Alert, Toggle, Select, SearchSelect, Modal, ConfirmDialog, Img, EmptyState, Textarea } from '../../../components/ui';
import { useApi } from '../../../hooks/useApi';
import { useAuth } from '../../../context/AuthContext';
import { useToast } from '../../../context/ToastContext';
import { api } from '../../../lib/api';
import { dateTime } from '../../../lib/format';
import { PanelLoading } from '../../../components/panel/PanelLoading'; // spinner on desktop, skeleton in the admin app

const TYPES = {
  SeoHotel: { label: 'Hotel', plural: 'Hotels', edit: '/admin/seo/hotels' },
  SeoAttraction: { label: 'Attraction', plural: 'Attractions', edit: '/admin/seo/attractions' },
  Itinerary: { label: 'Itinerary', plural: 'Itineraries', edit: '/admin/seo/itineraries' },
  SeoArticle: { label: 'Article', plural: 'Articles', edit: '/admin/seo/articles' },
};
const STATUS = {
  received: ['Received', 'neutral'],
  processing: ['Processing', 'neutral'],
  published: ['Published', 'success'],
  approval: ['Waiting for approval', 'warning'],
  stored: ['Saved to library', 'neutral'],
  retrying: ['Trying again', 'warning'],
  failed: ['Failed', 'danger'],
};
const live = { refreshWhile: () => true, refreshEvery: 6000, refreshLimit: Infinity };

export function SeoTelegram() {
  const [tab, setTab] = useState('inbox');
  const status = useApi(() => api.get('/admin/seo/telegram').then((r) => ({ ...r, meta: {} })), [], live);
  if (status.error) return <ErrorState error={status.error} onRetry={status.reload} />;
  if (!status.data) return <PanelLoading kind="form" />;
  const s = status.data;
  const authorised = s.chats.filter((c) => c.authorised).length;
  return (
    <div>
      <PageHeader title="Telegram publishing" subtitle="Post a content pack to your channel and it becomes a blog page" />
      <Connection s={s} authorised={authorised} />
      <Tabs className="mb-5 mt-6" value={tab} onChange={setTab} tabs={[{ value: 'inbox', label: 'Inbox' }, { value: 'channels', label: `Channels (${authorised})` }, { value: 'send', label: 'Send message' }, { value: 'guide', label: 'How to post' }]} />
      {tab === 'inbox' && <Inbox />}
      {tab === 'channels' && <Channels s={s} reload={status.reload} />}
      {tab === 'send' && <SendMessage s={s} />}
      {tab === 'guide' && <Guide />}
    </div>
  );
}

function Connection({ s, authorised }) {
  const state = !s.tokenSet ? ['Not set up', 'neutral'] : s.lastError ? ['Not connected', 'danger'] : s.here || s.elsewhere ? ['Connected', 'success'] : ['Waiting', 'warning'];
  return (
    <div className="space-y-3">
      <div className="card card-pad flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <span className="flex items-center gap-2 font-bold"><Radio size={16} />Bot {s.username ? `@${s.username}` : ''}<Badge tone={state[1]}>{state[0]}</Badge></span>
        {s.lastPollAt && <span className="text-muted">Last checked {dateTime(s.lastPollAt)}</span>}
        {s.elsewhere && <span className="text-muted">Another server is reading the bot (normally the live website).</span>}
      </div>
      {!s.tokenSet && (
        <Alert title="Connect your bot (one time)">
          <ol className="list-decimal space-y-1 pl-5">
            <li>In Telegram, open <b>@BotFather</b>, send <b>/newbot</b> and follow the steps. It gives you a token.</li>
            <li>Save the token in <Link className="font-semibold text-primary" to="/admin/settings/env">Env management</Link> under “Telegram publishing” (master admin).</li>
            <li>Create a private channel for your content and add the bot as an <b>administrator</b> of it.</li>
            <li>Post any message in that channel, then switch the channel on in the Channels tab.</li>
          </ol>
        </Alert>
      )}
      {s.tokenSet && !s.receive && <Alert tone="warning">This server is set not to read the bot (TELEGRAM_RECEIVE=false).</Alert>}
      {s.tokenSet && s.lastError && <Alert tone="danger">{s.lastError}</Alert>}
      {s.tokenSet && !authorised && <Alert tone="warning">No channel is switched on yet, so nothing is being published. Post a message in your channel, then switch it on in the Channels tab.</Alert>}
      {s.localImages && s.here && <Alert tone="warning">This computer is reading the bot and saves pictures on itself. They will not appear on the live website. Use Cloudinary (Developer → Image setting), or add the token on the live server only.</Alert>}
    </div>
  );
}

function Inbox() {
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const [view, setView] = useState(null);
  const [del, setDel] = useState(null);
  const toast = useToast();
  const { data, meta, loading, error, reload } = useApi(() => api.get('/admin/seo/telegram/intakes', { status: filter || undefined, page, limit: 20 }), [filter, page], live);
  const act = async (fn) => { try { const { message } = await fn(); toast.success(message); reload(); } catch (e) { toast.error(e); } };
  const badge = (r) => {
    if (r.pageStatus === 'deleted') return <Badge>Page deleted</Badge>;
    const [label, tone] = STATUS[r.pageStatus === 'published' ? 'published' : r.status] || [r.status, 'neutral'];
    return <Badge tone={tone}>{label}</Badge>;
  };
  return (
    <>
      <Select className="mb-4 max-w-xs" value={filter} onChange={(e) => { setFilter(e.target.value); setPage(1); }} options={[{ value: '', label: 'All posts' }, ...Object.entries(STATUS).map(([value, [label]]) => ({ value, label }))]} />
      <DataTable
        rows={data} loading={loading && !data} error={error} onRetry={reload} meta={meta} onPage={setPage}
        empty={<EmptyState icon={Send} title="No posts yet" text="Posts from your switched-on channels appear here a few seconds after you send them." />}
        columns={[
          { key: 'title', label: 'Post', render: (r) => (
            <div className="flex items-start gap-3">
              {r.thumb ? <Img src={r.thumb} alt="" className="h-12 w-16 flex-none rounded-md" /> : <span className="grid h-12 w-16 flex-none place-items-center rounded-md bg-surface text-muted"><Send size={16} /></span>}
              <div className="min-w-0 max-w-md">
                <p className="font-semibold">{r.title || r.preview?.split('\n')[0]?.slice(0, 80) || 'Photos / videos'}</p>
                <p className="text-xs text-muted">{[r.contentType && TYPES[r.contentType]?.label, r.channel, r.images && `${r.images} photo${r.images > 1 ? 's' : ''}`, r.videos && `${r.videos} video${r.videos > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}</p>
                {r.error && <p className="mt-1 text-xs font-semibold text-danger">{r.error}</p>}
                {r.warnings?.length > 0 && <p className="mt-1 text-xs text-warning">{r.warnings.join(' · ')}</p>}
              </div>
            </div>
          ) },
          { key: 'status', label: 'Status', render: badge },
          { key: 'createdAt', label: 'Posted', render: (r) => <span className="text-xs text-muted">{dateTime(r.createdAt)}</span> },
          { key: 'actions', label: '', align: 'right', render: (r) => (
            <div className="flex justify-end gap-1">
              {r.contentId && r.pageStatus !== 'deleted' && <Link className="btn btn-soft btn-xs" to={`${TYPES[r.contentType].edit}/${r.contentId}`}>{r.pageStatus === 'published' ? 'Edit page' : 'Check and publish'}</Link>}
              <Button size="xs" variant="ghost" icon={Eye} aria-label="See the original post" onClick={() => setView(r)} />
              {['failed', 'retrying'].includes(r.status) && <Button size="xs" variant="ghost" icon={RotateCcw} aria-label="Run again" onClick={() => act(() => api.post(`/admin/seo/telegram/intakes/${r._id}/retry`))} />}
              <Button size="xs" variant="ghost" icon={Trash2} className="text-danger" aria-label="Remove from list" onClick={() => setDel(r)} />
            </div>
          ) },
        ]}
      />
      <Modal open={Boolean(view)} onClose={() => setView(null)} title="Original post">
        <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-brand bg-surface p-3 text-sm">{view?.preview || 'No text in this post.'}</pre>
      </Modal>
      <ConfirmDialog open={Boolean(del)} onClose={() => setDel(null)} title="Remove from this list?" message="Only the entry is removed. The page and photos made from it stay." confirmLabel="Remove" onConfirm={async () => { await act(() => api.del(`/admin/seo/telegram/intakes/${del._id}`)); setDel(null); }} />
    </>
  );
}

function ChannelName({ c, canEdit, onSave }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const done = () => { setEditing(false); if (name.trim() !== (c.label || c.title || '')) onSave(name.trim()); };
  if (!editing) return <p className="flex items-center gap-2 font-extrabold">{c.label || c.title}{canEdit && <button type="button" aria-label="Rename channel" className="text-muted hover:text-ink" onClick={() => { setName(c.label || c.title || ''); setEditing(true); }}><Pencil size={14} /></button>}</p>;
  return <input autoFocus className="input input-sm w-64" maxLength={80} value={name} placeholder={c.title} onChange={(e) => setName(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') setEditing(false); }} />;
}

function Channels({ s, reload }) {
  const { isMaster } = useAuth();
  const toast = useToast();
  const { data: cities } = useApi(() => api.get('/admin/seo/cities', { limit: 200, sort: 'name' }), []);
  const run = async (fn, quiet) => { try { const { message } = await fn(); if (!quiet) toast.success(message); reload(); } catch (e) { toast.error(e); } };
  const save = (chat, patch) => run(() => api.put(`/admin/seo/telegram/chats/${chat._id}`, patch), true);
  const names = Object.fromEntries((cities || []).map((c) => [c._id, c.name]));
  const chosen = (c) => (c.cities?.length ? c.cities : c.city ? [c.city] : []).map(String);
  return (
    <div className="space-y-4">
      {!isMaster && <Alert>Only the master admin can change these.</Alert>}
      {!s.chats.length && <div className="card"><EmptyState icon={Radio} title="No channel seen yet" text="Add the bot as an administrator of your channel and post one message there. It then appears here." /></div>}
      {s.chats.map((c) => (
        <div key={c._id} className="card card-pad space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><ChannelName c={c} canEdit={isMaster} onSave={(label) => save(c, { label })} /><p className="text-xs text-muted">{c.kind === 'channel' ? 'Channel' : c.kind === 'private' ? 'Direct chat with the bot' : 'Group'}</p></div>
            {isMaster && <Button size="xs" variant="ghost" icon={Trash2} className="text-danger" onClick={() => run(() => api.del(`/admin/seo/telegram/chats/${c._id}`))}>Remove</Button>}
          </div>
          {c.kind === 'channel' && <Toggle label="Publish from this channel" description="Switch on only for your own channel: everything posted there goes to your website." checked={c.authorised} disabled={!isMaster} onChange={(v) => save(c, { authorised: v })} />}
          {c.authorised && (
            <>
              <div className="max-w-xl">
                <p className="field-label">Destinations</p>
                <div className="mb-2 flex flex-wrap gap-2">
                  {chosen(c).map((id) => <span key={id} className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-3 py-1 text-sm font-semibold text-primary">{names[id] || 'City'}{isMaster && <button type="button" aria-label="Remove" onClick={() => save(c, { cities: chosen(c).filter((x) => x !== id) })}><X size={14} /></button>}</span>)}
                  {!chosen(c).length && <span className="text-sm text-muted">None chosen</span>}
                </div>
                <SearchSelect placeholder="Add a destination" value="" disabled={!isMaster} onChange={(e) => e.target.value && save(c, { cities: [...chosen(c), e.target.value] })} options={(cities || []).filter((x) => !chosen(c).includes(x._id)).map((x) => ({ value: x._id, label: x.name }))} />
                {isMaster && (
                  <div className="mt-2 flex gap-2">
                    <Button size="xs" variant="outline" disabled={chosen(c).length === (cities || []).length} onClick={() => save(c, { cities: (cities || []).map((x) => x._id) })}>Add all destinations</Button>
                    <Button size="xs" variant="ghost" disabled={!chosen(c).length} onClick={() => save(c, { cities: [] })}>Clear all</Button>
                  </div>
                )}
                <p className="field-hint">One destination: used when a post has no “City:” line. Several: every post needs a “City:” line naming one of them.</p>
              </div>
              <div>
                <p className="field-label">Publish immediately</p>
                <p className="mb-2 text-xs text-muted">Types that are off are saved for you to check and publish.</p>
                <div className="flex flex-wrap gap-x-8 gap-y-3">
                  {Object.entries(TYPES).map(([key, t]) => (
                    <Toggle key={key} label={t.plural} description={s.approval[key] ? 'Approval is required in SEO settings' : undefined} disabled={!isMaster || s.approval[key]} checked={!s.approval[key] && c.autoPublish?.includes(key)} onChange={(v) => save(c, { autoPublish: v ? [...(c.autoPublish || []), key] : c.autoPublish.filter((x) => x !== key) })} />
                  ))}
                </div>
              </div>
            </>
          )}
          <Toggle label="Send alerts here" description={c.kind === 'channel' ? 'Failed posts and approvals. Everyone in this channel will see them, so a direct chat with the bot is better.' : 'Failed posts and posts waiting for approval'} checked={c.alerts} disabled={!isMaster} onChange={(v) => save(c, { alerts: v })} />
        </div>
      ))}
      <div className="card card-pad space-y-4">
        <Toggle label="Let AI fill what is missing" description={s.aiReady ? 'Only for a missing title, content type or meta description. A page with an AI-written title always waits for your approval.' : 'No AI key is set up (Developer → AI model).'} checked={s.useAi} disabled={!isMaster} onChange={(v) => run(() => api.put('/admin/seo/telegram/options', { useAi: v }), true)} />
        {isMaster && <Button variant="outline" icon={Send} onClick={() => run(() => api.post('/admin/seo/telegram/test-alert'))}>Send a test alert</Button>}
      </div>
    </div>
  );
}

const LISTS = { SeoHotel: 'hotels', SeoAttraction: 'attractions', Itinerary: 'itineraries', SeoArticle: 'articles' };

function SendMessage({ s }) {
  const { isMaster } = useAuth();
  const toast = useToast();
  const [chatId, setChatId] = useState('');
  const [type, setType] = useState('SeoHotel');
  const [text, setText] = useState('');
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  const { data: pages } = useApi(() => api.get(`/admin/seo/${LISTS[type]}`, { status: 'published', limit: 200 }), [type]);
  const chat = s.chats.find((c) => c._id === chatId) || s.chats.find((c) => c.authorised) || s.chats[0];

  if (!isMaster) return <Alert>Only the master admin can send messages.</Alert>;
  if (!chat) return <div className="card"><EmptyState icon={Send} title="No channel yet" text="Add the bot to your channel and post one message there first." /></div>;

  const fill = async (id) => {
    if (!id) return;
    try { const { data } = await api.get(`/admin/seo/telegram/draft/${type}/${id}`); setText(data.text); } catch (e) { toast.error(e); }
  };
  const send = async () => {
    setSending(true);
    try { const { message } = await api.post(`/admin/seo/telegram/chats/${chat._id}/send`, { text }); toast.success(message); setText(''); } catch (e) { toast.error(e); }
    setSending(false);
    setAsking(false);
  };

  return (
    <div className="card card-pad max-w-2xl space-y-4">
      <p className="text-sm text-muted">For announcements to your readers. A message sent from here does not create a page.</p>
      <Select label="Send to" value={chat._id} onChange={(e) => setChatId(e.target.value)} options={s.chats.map((c) => ({ value: c._id, label: c.label || c.title }))} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Write it from a page (optional)" value={type} onChange={(e) => setType(e.target.value)} options={Object.entries(TYPES).map(([value, t]) => ({ value, label: t.plural }))} />
        <Select label="Published page" value="" onChange={(e) => fill(e.target.value)} options={[{ value: '', label: pages?.length ? 'Choose a page' : 'No published page yet' }, ...(pages || []).map((p) => ({ value: p._id, label: p.name || p.title }))]} />
      </div>
      {!s.publicSite && <p className="text-xs text-muted">The page link is added on the live website only.</p>}
      <Textarea label="Message" rows={8} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Type your message, or choose a page above and edit the text" />
      <Button icon={Send} disabled={!text.trim()} onClick={() => setAsking(true)}>Send</Button>
      <ConfirmDialog open={asking} onClose={() => setAsking(false)} title={`Send to ${(chat.label || chat.title)}?`} message="Everyone there will see this message now." confirmLabel="Send" tone="primary" loading={sending} onConfirm={send} />
    </div>
  );
}

const EXAMPLES = [
  ['Hotel', `#hotel
Title: Lake View Palace
City: Udaipur
Stars: 4
Category: Budget hotels
Address: Lal Ghat, Udaipur
Amenities: Free Wi-Fi, Rooftop restaurant, Parking
Description: A heritage stay on the edge of Lake Pichola.

## Rooms
Rooms open on to a courtyard.

Q: Is parking available?
A: Yes, in front of the hotel.`],
  ['Tourist attraction', `#attraction
Title: City Palace
City: Udaipur
Kind: Palace
Timings: 9:30 am - 5:30 pm
Entry fee: Rs 300
Description: A palace complex above Lake Pichola.`],
  ['Itinerary', `#itinerary
Title: Udaipur in 2 days
City: Udaipur

Day 1: Old city
09:00 - City Palace
17:00 - Boat ride on Lake Pichola
Meals: Breakfast, Dinner

Day 2: Hills
10:00 - Monsoon Palace`],
  ['Article / guide', `#article
Title: Best time to visit Udaipur
City: Udaipur
Keywords: udaipur weather, udaipur in winter

October to March is the pleasant season.

## Winter
Days are mild and evenings are cool.`],
];

function Guide() {
  return (
    <div className="space-y-4">
      <div className="card card-pad text-sm">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>Send the text and photos as <b>one post</b> (photos with a caption). For long text, send the photos, then reply to that post with the text.</li>
          <li>A single short line without a tag or title, such as “hello”, is ignored.</li>
          <li>Only a title is needed. Anything else you leave out is listed as a warning, and you can add it later.</li>
          <li><b>Edit</b> the post in Telegram to update its page, until someone edits that page here.</li>
          <li>Telegram splits very long messages and gives bots files up to 20 MB. Send videos as MP4.</li>
          <li>Write only facts you have checked. A star rating stays hidden until you tick it as verified.</li>
        </ul>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {EXAMPLES.map(([name, text]) => (
          <div key={name} className="card card-pad">
            <p className="mb-2 font-extrabold">{name}</p>
            <pre className="overflow-x-auto whitespace-pre-wrap rounded-brand bg-surface p-3 text-xs leading-relaxed">{text}</pre>
          </div>
        ))}
      </div>
    </div>
  );
}
