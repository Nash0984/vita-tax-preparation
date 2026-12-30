import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Button } from './ui-lite';

export interface DemoPersonaOption {
  key: string;
  label: string;
  role: string;
}

export interface DemoStatusView {
  enabled: boolean;
  personas: DemoPersonaOption[];
}

let cached: Promise<DemoStatusView> | null = null;

/** Test hook: forget the answer so the next mount asks again. */
export function resetPracticeBannerCache(): void {
  cached = null;
}

export function fetchDemoStatus(): Promise<DemoStatusView> {
  cached ??= api
    .get<{ enabled?: unknown; personas?: unknown }>('/api/auth/demo/status')
    .then((status) => ({
      enabled: status?.enabled === true,
      personas:
        status?.enabled === true && Array.isArray(status.personas)
          ? (status.personas as DemoPersonaOption[])
          : [],
    }))
    .catch(() => ({ enabled: false, personas: [] }));
  return cached;
}

export function useDemoStatus(): DemoStatusView {
  const [status, setStatus] = useState<DemoStatusView>({
    enabled: false,
    personas: [],
  });
  useEffect(() => {
    let active = true;
    void fetchDemoStatus().then((value) => {
      if (active) setStatus(value);
    });
    return () => {
      active = false;
    };
  }, []);
  return status;
}

export interface PracticeBannerProps {
  currentUsername?: string | null;
  onSwitchPersona?: (persona: DemoPersonaOption) => Promise<void>;
}

/** On every page of a demo site, so nobody mistakes it for the real service, with one-click role switching across the full application. */
export default function PracticeBanner({
  currentUsername,
  onSwitchPersona,
}: PracticeBannerProps = {}) {
  const { enabled, personas } = useDemoStatus();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  if (!enabled) return null;

  const showSwitcher =
    Boolean(currentUsername) && Boolean(onSwitchPersona) && personas.length > 0;

  async function handleSwitch(persona: DemoPersonaOption) {
    if (!onSwitchPersona || busyKey !== null) return;
    setBusyKey(persona.key);
    try {
      await onSwitchPersona(persona);
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="practice-banner" role="region" aria-label="Practice site notice">
      <div className="practice-banner-inner">
        <div className="practice-banner-copy">
          <strong>Practice site.</strong> Do not enter real information. Every household here is made up, and nothing is sent to the IRS.
        </div>
        {showSwitcher ? (
          <div
            className="practice-switcher"
            role="group"
            aria-label="Switch practice role"
          >
            <span className="practice-switcher-label">Switch role:</span>
            {personas.map((persona) => {
              const active = currentUsername === `demo.${persona.key}`;
              return (
                <Button
                  key={persona.key}
                  variant={active ? 'primary' : 'secondary'}
                  disabled={active || (busyKey !== null && busyKey !== persona.key)}
                  loading={busyKey === persona.key}
                  aria-current={active ? 'true' : undefined}
                  onClick={() => void handleSwitch(persona)}
                >
                  {persona.label.replace(/^Demo\s+/i, '')}
                </Button>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}
