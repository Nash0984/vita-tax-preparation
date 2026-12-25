import React from 'react';
import { translateStatus, getStatusTone } from './i18n';

export function StatusBadge({ status, lang = 'en' }: { status: string; lang?: string }) {
  const label = translateStatus(status, lang);
  const tone = getStatusTone(status);

  let className = 'pf-badge';
  if (tone === 'success') className += ' pf-badge-success';
  if (tone === 'warning') className += ' pf-badge-warning';
  if (tone === 'danger') className += ' pf-badge-danger';

  return <span className={className}>{label}</span>;
}

export function PriorityBadge({ priority, lang = 'en' }: { priority: string; lang?: string }) {
  if (!priority || priority === 'normal') return null;
  const isHigh = priority === 'high' || priority === 'urgent';
  
  let label = priority.toUpperCase();
  if (lang === 'es') {
    if (priority === 'low') label = 'BAJA';
    if (priority === 'high') label = 'ALTA';
    if (priority === 'urgent') label = 'URGENTE';
  }

  return (
    <span className={`pf-badge ${isHigh ? 'pf-badge-danger' : 'pf-badge-warning'}`}>
      {label}
    </span>
  );
}

export function formatDate(isoString?: string, lang: string = 'en') {
  if (!isoString) return '—';
  try {
    const locale = lang === 'es' ? 'es-US' : 'en-US';
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(isoString));
  } catch {
    return isoString;
  }
}

export function formatDuration(seconds: number) {
  if (!seconds) return '—';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 24) return `${Math.floor(hours / 24)} days`;
  if (hours > 0) return `${hours} hrs ${minutes} mins`;
  return `${minutes} mins`;
}

export function getShortReference(id: string) {
  return id.substring(0, 8).toUpperCase();
}
