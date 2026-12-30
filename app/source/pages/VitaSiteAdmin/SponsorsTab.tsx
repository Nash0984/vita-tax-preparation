import { useState } from 'react';
import { Button, Card, Modal, Input, Checkbox, useToast, Badge } from '../../components/ui-lite';
import { api, errorMessage } from '../../lib/api';
import type { Sponsor, OperationsData } from './types';

export function SponsorsTab({ data, refresh }: { data: OperationsData; refresh: () => void }) {
  const [editing, setEditing] = useState<Sponsor | Partial<Sponsor> | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const toast = useToast();

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);
    const fd = new FormData(e.currentTarget);
    const payload = {
      name: fd.get('name') as string,
      contactName: fd.get('contactName') as string || null,
      contactEmail: fd.get('contactEmail') as string || null,
      contactPhone: fd.get('contactPhone') as string || null,
      active: fd.get('active') === 'on',
    };

    try {
      if (editing && 'id' in editing && editing.id) {
        await api.patch(`/api/admin/sponsors/${editing.id}`, payload);
        toast.success('Sponsor updated.');
      } else {
        await api.post('/api/admin/sponsors', payload);
        toast.success('Sponsor created.');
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
      await api.delete(`/api/admin/sponsors/${deletingId}`);
      toast.success('Sponsor deleted.');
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
        <h2 className="section-title" style={{ margin: 0 }}>Sponsors</h2>
        <Button data-testid="button-add-sponsor" onClick={() => setEditing({ active: true })}>Add Sponsor</Button>
      </div>

      <Card>
        {data.sponsors.length === 0 ? (
          <p className="muted">No sponsors found.</p>
        ) : (
          <div style={{ overflowX: 'auto' }} tabIndex={0} role="region" aria-label="Sponsors table">
            <table className="ui-table">
              <caption className="visually-hidden">VITA sponsors</caption>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Contact</th>
                  <th scope="col">Status</th>
                  <th scope="col" style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.sponsors.map(sponsor => (
                  <tr key={sponsor.id}>
                    <th scope="row" style={{ fontWeight: 600 }}>{sponsor.name}</th>
                    <td>
                      <div>{sponsor.contactName || '—'}</div>
                      <div style={{ fontSize: '0.85rem' }} className="muted">{sponsor.contactEmail}</div>
                    </td>
                    <td>
                      <Badge tone={sponsor.active ? 'success' : 'neutral'}>
                        {sponsor.active ? 'Active' : 'Inactive'}
                      </Badge>
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <Button variant="secondary" aria-label={`Edit ${sponsor.name}`} onClick={() => setEditing(sponsor)} style={{ marginRight: '8px', padding: '0.25rem 0.75rem', minHeight: '32px' }}>Edit</Button>
                      <Button variant="danger" aria-label={`Delete ${sponsor.name}`} onClick={() => setDeletingId(sponsor.id)} style={{ padding: '0.25rem 0.75rem', minHeight: '32px' }}>Delete</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={!!editing} title={editing && 'id' in editing ? 'Edit Sponsor' : 'Add Sponsor'} onClose={() => setEditing(null)}>
        <form id="sponsor-form" onSubmit={handleSave} className="stack">
          <Input label="Name" name="name" defaultValue={editing?.name} required />
          <div className="row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
            <Input label="Contact Name" name="contactName" defaultValue={editing?.contactName || ''} />
            <Input label="Contact Phone" name="contactPhone" defaultValue={editing?.contactPhone || ''} />
          </div>
          <Input label="Contact Email" name="contactEmail" type="email" defaultValue={editing?.contactEmail || ''} />
          <Checkbox label="Active" name="active" defaultChecked={editing?.active ?? true} />
        </form>
        <div className="ui-modal-actions" style={{ marginTop: '1.5rem' }}>
          <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
          <Button type="submit" form="sponsor-form" loading={loading}>Save</Button>
        </div>
      </Modal>

      <Modal open={!!deletingId} title="Confirm Deletion" onClose={() => setDeletingId(null)}>
        <p>Are you sure you want to delete this sponsor? This action cannot be undone.</p>
        <div className="ui-modal-actions">
          <Button variant="secondary" onClick={() => setDeletingId(null)}>Cancel</Button>
          <Button variant="danger" onClick={handleDelete} loading={loading}>Delete</Button>
        </div>
      </Modal>
    </div>
  );
}
