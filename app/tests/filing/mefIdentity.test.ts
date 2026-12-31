import { describe, expect, it } from 'vitest';
import { readMefIdentity } from '../../server/filing/mefIdentity';

const NAMES = ['jawn_vita_efile_diy_mef_efin', 'jawn_vita_efile_diy_mef_software_id', 'jawn_vita_efile_diy_mef_etin'];

describe('readMefIdentity', () => {
  it('reports every missing or malformed identifier', () => {
    expect(readMefIdentity({ jawn_vita_efile_diy_mef_efin: ' 123456 ', jawn_vita_efile_diy_mef_etin: '123456' }))
      .toEqual({ missing: NAMES });
  });

  it('returns well-formed identifiers', () => {
    expect(readMefIdentity({
      jawn_vita_efile_diy_mef_efin: '012345',
      jawn_vita_efile_diy_mef_software_id: '12345678',
      jawn_vita_efile_diy_mef_etin: '54321',
    })).toEqual({ efin: '012345', softwareId: '12345678', etin: '54321', missing: [] });
  });
});
