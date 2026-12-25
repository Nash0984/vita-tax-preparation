import { useState } from 'react';
import { Badge, Button, Card, Checkbox, Input, Modal, Select, useToast } from '../../components/ui-lite';
import { api, errorMessage } from '../../lib/api';
import type { OperationsData, SiteHour } from './types';

const days = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
export function HoursTab({ data, refresh }: { data: OperationsData; refresh: () => void }) {
  const [editing, setEditing] = useState<SiteHour | Partial<SiteHour> | null>(null);
  const [loading, setLoading] = useState(false);
  const toast = useToast();
  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoading(true);
    const values = new FormData(event.currentTarget);
    const closed = values.get('closed') === 'on';
    const payload = { siteId: String(values.get('siteId')), weekday: Number(values.get('weekday')), closed, openTime: closed ? null : String(values.get('openTime')), closeTime: closed ? null : String(values.get('closeTime')) };
    try {
      if (editing && 'id' in editing && editing.id) await api.patch(`/api/admin/site-hours/${editing.id}`, payload);
      else await api.post('/api/admin/site-hours', payload);
      toast.success('Site hours saved.');
      setEditing(null);
      refresh();
    } catch (error) { toast.error(errorMessage(error)); } finally { setLoading(false); }
  };
  const remove = async (id: string) => {
    if (!window.confirm('Delete these site hours?')) return;
    try { await api.delete(`/api/admin/site-hours/${id}`); toast.success('Site hours deleted.'); refresh(); }
    catch (error) { toast.error(errorMessage(error)); }
  };
  return <div className="stack">
    <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}><h2 className="section-title" style={{margin:0}}>Hours and availability</h2><Button data-testid="button-add-hours" onClick={() => setEditing({ weekday: 1, closed: false })}>Add hours</Button></div>
    <Card>{data.hours.length === 0 ? <p className="muted">No operating hours recorded.</p> : <div style={{overflowX:'auto'}}><table className="ui-table"><caption className="sr-only">Site operating hours</caption><thead><tr><th>Site</th><th>Day</th><th>Hours</th><th>Actions</th></tr></thead><tbody>{data.hours.map((hour) => <tr key={hour.id}><td>{data.sites.find((site) => site.id === hour.siteId)?.name ?? hour.siteId}</td><td>{days[hour.weekday]}</td><td>{hour.closed ? <Badge>Closed</Badge> : `${hour.openTime}–${hour.closeTime}`}</td><td><Button variant="secondary" onClick={() => setEditing(hour)}>Edit</Button> <Button variant="danger" onClick={() => remove(hour.id)}>Delete</Button></td></tr>)}</tbody></table></div>}</Card>
    <Modal open={!!editing} title="Site hours" onClose={() => setEditing(null)}><form id="hours-form" className="stack" onSubmit={save}>
      <Select label="Site" name="siteId" required defaultValue={editing?.siteId} options={data.sites.map((site) => ({value:site.id,label:site.name}))} placeholder="Select site" />
      <Select label="Day" name="weekday" required defaultValue={String(editing?.weekday ?? 1)} options={days.map((label,value)=>({label,value:String(value)}))} />
      <Checkbox label="Closed all day" name="closed" defaultChecked={editing?.closed} />
      <Input label="Opens" name="openTime" type="time" defaultValue={editing?.openTime ?? '09:00'} />
      <Input label="Closes" name="closeTime" type="time" defaultValue={editing?.closeTime ?? '17:00'} />
    </form><div className="ui-modal-actions"><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button type="submit" form="hours-form" loading={loading}>Save</Button></div></Modal>
  </div>;
}