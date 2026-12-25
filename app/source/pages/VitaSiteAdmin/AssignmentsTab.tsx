import { useState } from 'react';
import { Badge, Button, Card, Input, Modal, Select, useToast } from '../../components/ui-lite';
import { api, errorMessage } from '../../lib/api';
import {
  getVitaRoleDisplayName,
  VITA_ASSIGNMENT_ROLE_OPTIONS,
} from '../../lib/vitaRoleLabels';
import type { Assignment, OperationsData } from './types';

export function AssignmentsTab({ data, refresh }: { data: OperationsData; refresh: () => void }) {
  const [editing, setEditing] = useState<Assignment | Partial<Assignment> | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const toast = useToast();
  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoading(true);
    const values = new FormData(event.currentTarget);
    const payload = {
      volunteerUserId: String(values.get('volunteerUserId')),
      siteId: String(values.get('siteId')),
      role: String(values.get('role')),
      status: String(values.get('status')),
      startsAt: String(values.get('startsAt')),
      endsAt: String(values.get('endsAt')) || null,
      weeklyCapacityHours: Number(values.get('weeklyCapacityHours')),
    };
    try {
      if (editing && 'id' in editing && editing.id) await api.patch(`/api/admin/assignments/${editing.id}`, payload);
      else await api.post('/api/admin/assignments', payload);
      toast.success(editing && 'id' in editing ? 'Assignment updated.' : 'Volunteer assigned.');
      setEditing(null);
      refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  };
  const remove = async () => {
    if (!deletingId) return;
    setLoading(true);
    try {
      await api.delete(`/api/admin/assignments/${deletingId}`);
      toast.success('Assignment deleted.');
      setDeletingId(null);
      refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  };
  return <div className="stack">
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <h2 className="section-title" style={{ margin: 0 }}>Site assignments</h2>
      <Button data-testid="button-add-assignment" onClick={() => setEditing({ status: 'active', role: 'vita_preparer', weeklyCapacityHours: 8 })}>Assign volunteer</Button>
    </div>
    <Card>{data.assignments.length === 0 ? <p className="muted">No site assignments.</p> : <div style={{ overflowX: 'auto' }}><table className="ui-table"><caption className="sr-only">Volunteer site assignments</caption><thead><tr><th>Volunteer</th><th>Site</th><th>Role</th><th>Hours/week</th><th>Status</th><th>Actions</th></tr></thead><tbody>{data.assignments.map((assignment) => <tr key={assignment.id} data-testid={`row-assignment-${assignment.id}`}><td>{data.volunteers.find((v) => v.id === assignment.volunteerUserId)?.username ?? assignment.volunteerUserId}</td><td>{data.sites.find((s) => s.id === assignment.siteId)?.name ?? assignment.siteId}</td><td>{getVitaRoleDisplayName(assignment.role)}</td><td>{assignment.weeklyCapacityHours}</td><td><Badge tone={assignment.effectiveStatus === 'active' ? 'success' : 'neutral'}>{assignment.effectiveStatus.replace(/_/g, ' ')}</Badge></td><td><Button variant="secondary" onClick={() => setEditing(assignment)}>Edit</Button> <Button variant="danger" onClick={() => setDeletingId(assignment.id)}>Delete</Button></td></tr>)}</tbody></table></div>}</Card>
    <Modal open={!!editing} title={editing && 'id' in editing ? 'Edit assignment' : 'Assign volunteer'} onClose={() => setEditing(null)}>
      <form id="assignment-form" className="stack" onSubmit={save}>
        <Select label="Volunteer" name="volunteerUserId" required defaultValue={editing?.volunteerUserId} options={data.volunteers.map((v) => ({ value: v.id, label: v.username }))} placeholder="Select volunteer" />
        <Select label="Site" name="siteId" required defaultValue={editing?.siteId} options={data.sites.map((s) => ({ value: s.id, label: s.name }))} placeholder="Select site" />
        <Select label="Assignment role" name="role" required defaultValue={editing?.role ?? 'vita_preparer'} options={VITA_ASSIGNMENT_ROLE_OPTIONS.map(({ value, label }) => ({ value, label }))} />
        <Select label="Status" name="status" required defaultValue={editing?.status ?? 'active'} options={['active','inactive','ended'].map((value) => ({ value, label: value }))} />
        <Input label="Starts on" name="startsAt" type="date" required defaultValue={editing?.startsAt?.slice(0,10)} />
        <Input label="Ends on" name="endsAt" type="date" defaultValue={editing?.endsAt?.slice(0,10)} />
        <Input label="Weekly capacity hours" name="weeklyCapacityHours" type="number" min={0} max={168} required defaultValue={editing?.weeklyCapacityHours ?? 8} />
      </form>
      <div className="ui-modal-actions"><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button type="submit" form="assignment-form" loading={loading}>Save</Button></div>
    </Modal>
    <Modal open={!!deletingId} title="Delete assignment?" onClose={() => setDeletingId(null)}><p>This removes the assignment record.</p><div className="ui-modal-actions"><Button variant="secondary" onClick={() => setDeletingId(null)}>Cancel</Button><Button variant="danger" loading={loading} onClick={remove}>Delete</Button></div></Modal>
  </div>;
}