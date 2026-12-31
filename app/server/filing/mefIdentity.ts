/** The IRS identifiers this app files under, read in one place. A malformed value counts as missing. */
const IDENTIFIERS = {
  efin: { name: 'jawn_vita_efile_diy_mef_efin', format: /^\d{6}$/ },
  softwareId: { name: 'jawn_vita_efile_diy_mef_software_id', format: /^\d{8}$/ },
  etin: { name: 'jawn_vita_efile_diy_mef_etin', format: /^\d{5}$/ },
} as const;

export interface MefIdentity {
  efin?: string;
  softwareId?: string;
  etin?: string;
  /** Variable names that are unset or malformed. */
  missing: string[];
}

export function readMefIdentity(env: NodeJS.ProcessEnv): MefIdentity {
  const identity: MefIdentity = { missing: [] };
  for (const [key, { name, format }] of Object.entries(IDENTIFIERS)) {
    const value = env[name] ?? '';
    if (format.test(value)) identity[key as keyof typeof IDENTIFIERS] = value;
    else identity.missing.push(name);
  }
  return identity;
}
