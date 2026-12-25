import { useEffect, useState } from 'react';
import { api } from '../lib/api';

let cached: Promise<boolean> | null = null;

/** Test hook: forget the answer so the next mount asks again. */
export function resetPracticeBannerCache(): void {
  cached = null;
}

function isDemoSite(): Promise<boolean> {
  cached ??= api
    .get<{ enabled?: unknown }>('/api/auth/demo/status')
    .then((status) => status?.enabled === true)
    .catch(() => false);
  return cached;
}

/** On every page of a demo site, so nobody mistakes it for the real service. */
export default function PracticeBanner() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let active = true;
    void isDemoSite().then((value) => {
      if (active) setShow(value);
    });
    return () => {
      active = false;
    };
  }, []);
  if (!show) return null;
  return (
    <div className="practice-banner" role="note">
      <strong>Practice site.</strong> Do not enter real information. Every household here is made up, and nothing is sent to the IRS.
    </div>
  );
}
