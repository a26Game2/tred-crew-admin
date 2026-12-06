import { useEffect, useMemo, useState } from 'react';
import { Button, Card, DatePicker, Empty, Input, Modal, Segmented, Select, Space, Table, TimePicker, Typography, message } from 'antd';
import dayjs from 'dayjs';
import { getSession, request } from './api';

type EventRow = { id: string; name: string; startAt: string; endAt: string };
type UserRow = { id: string; fullName: string; status: string };
type Guest = { id: string; sequence: number; fullName: string; filename: string; createdAt: string; updatedAt: string; hasPhoto: boolean };
type Config = { operatorId: string; filenamePattern: string; closedAt: string | null };
type GuestPage = { rows: Guest[]; total: number };
const vn = (value: string) => new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(value));
const mediaBase = import.meta.env.DEV ? '/api/v1' : (import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1').replace(/\/$/, '');

function Photo({ eventId, guest }: { eventId: string; guest: Guest }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (!guest.hasPhoto) return;
    let url = ''; let active = true;
    fetch(`${mediaBase}/guest-checkin/${eventId}/guests/${guest.id}/photo`, { headers: { Authorization: `Bearer ${getSession()?.accessToken || ''}` } })
      .then(response => { if (!response.ok) throw new Error(); return response.blob(); })
      .then(blob => { url = URL.createObjectURL(blob); if (active) setSrc(url); }).catch(() => {});
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [eventId, guest.id, guest.hasPhoto]);
  return src ? <img src={src} alt={`Ảnh ${guest.fullName}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span style={{ color: '#8f96a1' }}>Không ảnh</span>;
}

export function GuestCheckinPage() {
  const [events, setEvents] = useState<EventRow[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [eventId, setEventId] = useState('');
  const [config, setConfig] = useState<Config | null>(null);
  const [operatorId, setOperatorId] = useState('');
  const [pattern, setPattern] = useState('glambot_{stt}_{name}');
  const [closed, setClosed] = useState(false);
  const [rows, setRows] = useState<Guest[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<50 | 100>(50);
  const [display, setDisplay] = useState<'gallery' | 'table'>('gallery');
  const [search, setSearch] = useState('');
  const [day, setDay] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [selected, setSelected] = useState<Guest | null>(null);
  const orderedEvents = useMemo(() => [...events].sort((a, b) => new Date(b.startAt).getTime() - new Date(a.startAt).getTime()), [events]);

  useEffect(() => {
    let active = true;
    const loadEvents = async () => {
      const first = await request<EventRow[]>('/events?page=1&pageSize=100&sort=desc');
      const all = [...first.data];
      for (let p = 2; p <= (first.meta?.totalPages || 1); p++) all.push(...(await request<EventRow[]>(`/events?page=${p}&pageSize=100&sort=desc`)).data);
      if (!active) return;
      setEvents(all);
      const now = Date.now();
      const ongoing = all.filter(event => new Date(event.startAt).getTime() <= now && new Date(event.endAt).getTime() >= now).sort((a, b) => new Date(a.endAt).getTime() - new Date(b.endAt).getTime())[0];
      const upcoming = all.filter(event => new Date(event.startAt).getTime() > now).sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime())[0];
      const recent = all.filter(event => new Date(event.endAt).getTime() < now).sort((a, b) => new Date(b.endAt).getTime() - new Date(a.endAt).getTime())[0];
      const nearest = ongoing || upcoming || recent;
      if (nearest) setEventId(current => current || nearest.id);
    };
    void loadEvents().catch(error => message.error(error.message));
    void request<UserRow[]>('/users?pageSize=100').then(result => { if (active) setUsers(result.data); }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!eventId) return;
    let active = true;
    void request<{ config: Config | null }>(`/guest-checkin/${eventId}`).then(result => {
      if (!active) return;
      setConfig(result.data.config);
      setOperatorId(result.data.config?.operatorId || '');
      setPattern(result.data.config?.filenamePattern || 'glambot_{stt}_{name}');
      setClosed(!!result.data.config?.closedAt);
    }).catch(error => message.error(error.message));
    return () => { active = false; };
  }, [eventId]);

  const loadGuests = async () => {
    if (!eventId) return;
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    if (search) params.set('search', search);
    if (day) {
      params.set('from', new Date(`${day}T${from || '00:00'}:00+07:00`).toISOString());
      params.set('to', new Date(`${day}T${to || '23:59'}:59.999+07:00`).toISOString());
    }
    const result = (await request<GuestPage>(`/guest-checkin/${eventId}/guests?${params}`)).data;
    setRows(result.rows); setTotal(result.total);
  };
  useEffect(() => {
    if (!eventId) return;
    void loadGuests().catch(error => message.error(error.message));
    const timer = setInterval(() => void loadGuests().catch(() => {}), 15000);
    return () => clearInterval(timer);
  }, [eventId, page, pageSize, search, day, from, to]);

  const save = async () => {
    try {
      const result = await request<Config>(`/guest-checkin/${eventId}/config`, { method: 'PUT', body: { operatorId, filenamePattern: pattern, closed } });
      setConfig(result.data); message.success('Đã lưu cấu hình check-in');
    } catch (error) { message.error(error instanceof Error ? error.message : 'Không lưu được cấu hình'); }
  };
  const changeEvent = (id: string) => { setEventId(id); setPage(1); setRows([]); setTotal(0); setSelected(null); setDay(''); setFrom(''); setTo(''); };
  const changeFilter = (setter: (value: string) => void, value: string) => { setter(value); setPage(1); };
  const pager = <Space style={{ justifyContent: 'flex-end', width: '100%', marginTop: 16 }}><Button disabled={page <= 1} onClick={() => setPage(page - 1)}>Trước</Button><span>Trang {page} / {Math.max(1, Math.ceil(total / pageSize))}</span><Button disabled={page * pageSize >= total} onClick={() => setPage(page + 1)}>Tiếp</Button></Space>;

  return <Space direction="vertical" size="large" style={{ width: '100%' }}>
    <Typography.Title level={2}>Check-in khách sự kiện</Typography.Title>
    <Select showSearch optionFilterProp="label" style={{ width: 500, maxWidth: '100%' }} placeholder="Chọn sự kiện" value={eventId || undefined} options={orderedEvents.map(event => ({ value: event.id, label: `${event.name} · ${vn(event.startAt)}` }))} onChange={changeEvent} />
    {eventId && <>
      <Card title="Cấu hình check-in"><Space wrap>
        <Select showSearch optionFilterProp="label" style={{ width: 260 }} placeholder="Người thao tác" value={operatorId || undefined} options={users.filter(user => user.status === 'ACTIVE').map(user => ({ value: user.id, label: user.fullName }))} onChange={setOperatorId} />
        <Select style={{ width: 260 }} value={pattern} options={['glambot_{stt}_{name}', 'event_{stt}_{name}', 'glambot_{stt}'].map(value => ({ value, label: value }))} onChange={setPattern} />
        <Button onClick={() => setClosed(value => !value)}>{closed ? 'Mở check-in' : 'Đóng check-in'}</Button>
        <Button type="primary" disabled={!operatorId || getSession()?.user.role !== 'ADMIN'} onClick={() => void save()}>Lưu cấu hình</Button>
      </Space><p>{config?.closedAt ? 'Đã đóng check-in. Gallery vẫn xem được.' : 'Đang mở check-in.'}</p></Card>
      <Card title={`Khách · ${total}`} extra={<Space><Segmented options={[{ label: 'Gallery', value: 'gallery' }, { label: 'Bảng', value: 'table' }]} value={display} onChange={value => setDisplay(value as 'gallery' | 'table')} /><Select value={pageSize} style={{ width: 130 }} options={[{ value: 50, label: '50 / trang' }, { value: 100, label: '100 / trang' }]} onChange={value => { setPageSize(value); setPage(1); }} /></Space>}>
        <Space wrap align="center"><Input placeholder="Tìm khách / tên file" value={search} onChange={event => changeFilter(setSearch, event.target.value)} /><DatePicker aria-label="Ngày check-in" placeholder="Chọn ngày" format="DD/MM/YYYY" value={day ? dayjs(day) : null} onChange={value => { setDay(value?.format('YYYY-MM-DD') || ''); setFrom(''); setTo(''); setPage(1); }} allowClear /><TimePicker.RangePicker aria-label="Khoảng giờ check-in" format="HH:mm" placeholder={['Từ giờ', 'Đến giờ']} value={[from ? dayjs(`2000-01-01T${from}`) : null, to ? dayjs(`2000-01-01T${to}`) : null]} onChange={(_values, times) => { setFrom(times[0]); setTo(times[1]); setPage(1); }} disabled={!day} allowClear /><Typography.Text type="secondary">Giờ Việt Nam</Typography.Text></Space>
        {display === 'gallery' ? <>{rows.length ? <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))', gap: 12, marginTop: 20 }}>{rows.map(guest => <button key={guest.id} onClick={() => setSelected(guest)} style={{ textAlign: 'left', background: '#fff', border: '1px solid #e7e9ed', borderRadius: 10, padding: 8, cursor: 'pointer' }}><div style={{ height: 120, background: '#f1f2f4', position: 'relative', overflow: 'hidden', borderRadius: 7, display: 'grid', placeItems: 'center' }}><Photo eventId={eventId} guest={guest} /><span style={{ position: 'absolute', top: 5, left: 5, zIndex: 1, background: '#fff', padding: '2px 5px', borderRadius: 5, fontSize: 12 }}>#{guest.sequence}</span></div><strong>{guest.fullName}</strong><br/><small>{vn(guest.updatedAt)}</small></button>)}</div> : <Empty description="Chưa có khách phù hợp" style={{ marginTop: 28 }} />}{pager}</> : <Table rowKey="id" dataSource={rows} pagination={false} style={{ marginTop: 18 }} onRow={guest => ({ onClick: () => setSelected(guest), style: { cursor: 'pointer' } })} columns={[{ title: 'STT', dataIndex: 'sequence', width: 80 }, { title: 'Khách', dataIndex: 'fullName' }, { title: 'Tên file', dataIndex: 'filename', render: (value: string) => <>{value} <Button size="small" onClick={event => { event.stopPropagation(); void navigator.clipboard.writeText(value); }}>Copy</Button></> }, { title: 'Cập nhật (VN)', dataIndex: 'updatedAt', render: vn }]} footer={() => pager} />}
      </Card>
      <Modal open={!!selected} onCancel={() => setSelected(null)} footer={null} title={selected ? `Khách #${selected.sequence}` : ''}>{selected && <><div style={{ width: 220, height: 220, background: '#f1f2f4' }}><Photo eventId={eventId} guest={selected} /></div><p>Họ tên: {selected.fullName}</p><p>Tên file: {selected.filename} <Button size="small" onClick={() => void navigator.clipboard.writeText(selected.filename)}>Copy</Button></p><p>Check-in: {vn(selected.createdAt)}</p><p>Cập nhật: {vn(selected.updatedAt)}</p></>}</Modal>
    </>}
  </Space>;
}
