import { useState } from 'react';
import { Button, Card, Modal, Input, Checkbox, Select, useToast, Badge } from '../../components/ui-lite';
import { api, errorMessage } from '../../lib/api';
import type { Site, OperationsData } from './types';

export function SitesTab({ data, refresh }: { data: OperationsData; refresh: () => void }) {
  const [editing, setEditing] = useState<Site | Partial<Site> | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const toast = useToast();

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);
    const fd = new FormData(e.currentTarget);
    const payload = {
      sponsorId: fd.get('sponsorId') as string,
      name: fd.get('name') as string,
      addressLine1: fd.get('addressLine1') as string || null,
      addressLine2: fd.get('addressLine2') as string || null,
      city: fd.get('city') as string || null,
      state: fd.get('state') as string || null,
      postalCode: fd.get('postalCode') as string || null,
      contactName: fd.get('contactName') as string || null,
      contactEmail: fd.get('contactEmail') as string || null,
      contactPhone: fd.get('contactPhone') as string || null,
      appointmentCapacity: Number(fd.get('appointmentCapacity')),
      concurrentCapacity: Number(fd.get('concurrentCapacity')),
      active: fd.get('active') === 'on',
    };

    try {
      if (editing && 'id' in editing && editing.id) {
        await api.patch(`/api/admin/sites/${editing.id}`, payload);
        toast.success('Site updated.');
      } else {
        await api.post('/api/admin/sites', payload);
        toast.success('Site created.');
      }
      setEditing(null);
      refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!deletingId) return;
    setLoading(true);
    try {
      await api.delete(`/api/admin/sites/${deletingId}`);
      toast.success('Site deleted.');
      setDeletingId(null);
      refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 className="section-title" style={{ margin: 0 }}>Sites</h2>
        <Button data-testid="button-add-site" onClick={() => setEditing({ active: true, appointmentCapacity: 0, concurrentCapacity: 1 })}>Add Site</Button>
      </div>

      <Card>
        {data.sites.length === 0 ? (
          <p className="muted">No sites found.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="ui-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Sponsor</th>
                  <th>Location</th>
                  <th>Capacity</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.sites.map(site => {
                  const sponsor = data.sponsors.find(s => s.id === site.sponsorId);
                  return (
                    <tr key={site.id}>
                      <td style={{ fontWeight: 600 }}>{site.name}</td>
                      <td>{sponsor?.name || 'Unknown'}</td>
                      <td>
                        <div>{site.city}{site.state ? `, ${site.state}` : ''}</div>
                      </td>
                      <td>
                        <div style={{ fontSize: '0.85rem' }}>Appt: {site.appointmentCapacity}</div>
                        <div style={{ fontSize: '0.85rem' }}>Concurrent: {site.concurrentCapacity}</div>
                      </td>
                      <td>
                        <Badge tone={site.active ? 'success' : 'neutral'}>
                          {site.active ? 'Active' : 'Inactive'}
                        </Badge>
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <Button variant="secondary" onClick={() => setEditing(site)} style={{ marginRight: '8px', padding: '0.25rem 0.75rem', minHeight: '32px' }}>Edit</Button>
                        <Button variant="danger" onClick={() => setDeletingId(site.id)} style={{ padding: '0.25rem 0.75rem', minHeight: '32px' }}>Delete</Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={!!editing} title={editing && 'id' in editing ? 'Edit Site' : 'Add Site'} onClose={() => setEditing(null)}>
        <form id="site-form" onSubmit={handleSave} className="stack">
          <Select 
            label="Sponsor" 
            name="sponsorId" 
            defaultValue={editing?.sponsorId} 
            required 
            options={data.sponsors.map(s => ({ label: s.name, value: s.id }))} 
            placeholder="Select a sponsor"
          />
          <Input label="Site Name" name="name" defaultValue={editing?.name} required />
          <div className="row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
             <Input label="Address Line 1" name="addressLine1" defaultValue={editing?.addressLine1 || ''} required />
            <Input label="Address Line 2" name="addressLine2" defaultValue={editing?.addressLine2 || ''} />
          </div>
          <div className="row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr' }}>
             <Input label="City" name="city" defaultValue={editing?.city || ''} required />
             <Input label="State" name="state" maxLength={2} defaultValue={editing?.state || ''} required />
             <Input label="ZIP" name="postalCode" defaultValue={editing?.postalCode || ''} required />
          </div>
          <div className="row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
            <Input label="Contact Name" name="contactName" defaultValue={editing?.contactName || ''} />
            <Input label="Contact Phone" name="contactPhone" defaultValue={editing?.contactPhone || ''} />
          </div>
          <Input label="Contact Email" name="contactEmail" type="email" defaultValue={editing?.contactEmail || ''} />
          <div className="row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
            <Input label="Appointment Capacity" name="appointmentCapacity" type="number" min={0} defaultValue={editing?.appointmentCapacity ?? 0} required />
            <Input label="Concurrent Capacity" name="concurrentCapacity" type="number" min={0} defaultValue={editing?.concurrentCapacity ?? 1} required />
          </div>
          <Checkbox label="Active" name="active" defaultChecked={editing?.active ?? true} />
        </form>
        <div className="ui-modal-actions" style={{ marginTop: '1.5rem' }}>
          <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
          <Button type="submit" form="site-form" loading={loading}>Save</Button>
        </div>
      </Modal>

      <Modal open={!!deletingId} title="Confirm Deletion" onClose={() => setDeletingId(null)}>
        <p>Are you sure you want to delete this site? This action cannot be undone.</p>
        <div className="ui-modal-actions">
          <Button variant="secondary" onClick={() => setDeletingId(null)}>Cancel</Button>
          <Button variant="danger" onClick={handleDelete} loading={loading}>Delete</Button>
        </div>
      </Modal>
    </div>
  );
}
