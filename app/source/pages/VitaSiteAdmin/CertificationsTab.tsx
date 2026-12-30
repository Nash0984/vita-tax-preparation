import { useState } from 'react';
import { Button, Card, Modal, Input, Select, useToast, Badge } from '../../components/ui-lite';
import { api, errorMessage } from '../../lib/api';
import { getVitaRoleDisplayName } from '../../lib/vitaRoleLabels';
import type { Certification, OperationsData } from './types';

export function CertificationsTab({ data, refresh }: { data: OperationsData; refresh: () => void }) {
  const [editing, setEditing] = useState<Certification | Partial<Certification> | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const toast = useToast();

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);
    const fd = new FormData(e.currentTarget);
    const payload = {
      volunteerUserId: fd.get('volunteerUserId') as string,
      level: fd.get('level') as string,
      certificationNumber: fd.get('certificationNumber') as string,
      issuedAt: fd.get('issuedAt') as string,
      expiresAt: fd.get('expiresAt') as string,
      verificationStatus: fd.get('verificationStatus') as string,
    };

    try {
      if (editing && 'id' in editing && editing.id) {
        await api.patch(`/api/admin/certifications/${editing.id}`, payload);
        toast.success('Certification updated.');
      } else {
        await api.post('/api/admin/certifications', payload);
        toast.success('Certification created.');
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
      await api.delete(`/api/admin/certifications/${deletingId}`);
      toast.success('Certification deleted.');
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
        <h2 className="section-title" style={{ margin: 0 }}>Volunteer Certifications</h2>
        <Button data-testid="button-add-certification" onClick={() => setEditing({ level: 'basic', verificationStatus: 'pending' })}>Record certification (Form 13615)</Button>
      </div>

      <Card>
        {data.certifications.length === 0 ? (
          <p className="muted">No certifications found.</p>
        ) : (
          <div style={{ overflowX: 'auto' }} tabIndex={0} role="region" aria-label="Volunteer certifications table">
            <table className="ui-table">
              <caption className="visually-hidden">Volunteer certifications</caption>
              <thead>
                <tr>
                  <th scope="col">Volunteer</th>
                  <th scope="col">Level</th>
                  <th scope="col">Cert #</th>
                  <th scope="col">Status</th>
                  <th scope="col" style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.certifications.map(cert => {
                  const volunteerLabel = data.volunteers.find((volunteer) => volunteer.id === cert.volunteerUserId)?.username ?? `${cert.volunteerUserId.substring(0, 8)}...`;
                  return (
                    <tr key={cert.id}>
                      <th scope="row" style={{ fontWeight: 600 }}>{volunteerLabel}</th>
                      <td style={{ textTransform: 'capitalize' }}>{cert.level}</td>
                      <td>{cert.certificationNumber || '—'}</td>
                      <td>
                        <Badge tone={cert.verificationStatus === 'verified' ? 'success' : cert.verificationStatus === 'rejected' ? 'danger' : 'warning'}>
                          {cert.verificationStatus}
                        </Badge>
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <Button variant="secondary" aria-label={`Edit certification for ${volunteerLabel}`} onClick={() => setEditing(cert)} style={{ marginRight: '8px', padding: '0.25rem 0.75rem', minHeight: '32px' }}>Edit</Button>
                        <Button variant="danger" aria-label={`Delete certification for ${volunteerLabel}`} onClick={() => setDeletingId(cert.id)} style={{ padding: '0.25rem 0.75rem', minHeight: '32px' }}>Delete</Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={!!editing} title={editing && 'id' in editing ? 'Edit certification' : 'Record certification (Form 13615)'} onClose={() => setEditing(null)}>
        <form id="cert-form" onSubmit={handleSave} className="stack">
           <Select label="Volunteer" name="volunteerUserId" defaultValue={editing?.volunteerUserId || ''} required options={data.volunteers.map((volunteer) => ({ value: volunteer.id, label: `${volunteer.username} (${getVitaRoleDisplayName(volunteer.role)})` }))} placeholder="Select a volunteer" />
          <Select 
            label="Certification Level" 
            name="level" 
            defaultValue={editing?.level} 
            required 
            options={[
              { label: 'Basic', value: 'basic' },
              { label: 'Advanced', value: 'advanced' },
            ]} 
          />
           <Input label="Certification Number" name="certificationNumber" defaultValue={editing?.certificationNumber || ''} required />
          <div className="row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
             <Input label="Issued On" name="issuedAt" type="date" defaultValue={editing?.issuedAt ? editing.issuedAt.substring(0, 10) : ''} required />
             <Input label="Expires On" name="expiresAt" type="date" defaultValue={editing?.expiresAt ? editing.expiresAt.substring(0, 10) : ''} required />
          </div>
          <Select 
            label="Verification Status" 
            name="verificationStatus" 
            defaultValue={editing?.verificationStatus} 
            required 
            options={[
              { label: 'Pending', value: 'pending' },
              { label: 'Verified', value: 'verified' },
              { label: 'Rejected', value: 'rejected' },
            ]} 
          />
        </form>
        <div className="ui-modal-actions" style={{ marginTop: '1.5rem' }}>
          <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
          <Button type="submit" form="cert-form" loading={loading}>Save</Button>
        </div>
      </Modal>

      <Modal open={!!deletingId} title="Confirm Deletion" onClose={() => setDeletingId(null)}>
        <p>Are you sure you want to delete this certification? This action cannot be undone.</p>
        <div className="ui-modal-actions">
          <Button variant="secondary" onClick={() => setDeletingId(null)}>Cancel</Button>
          <Button variant="danger" onClick={handleDelete} loading={loading}>Delete</Button>
        </div>
      </Modal>
    </div>
  );
}
