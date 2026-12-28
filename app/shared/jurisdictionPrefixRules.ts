// Ported from Nash0984/jawnarch/lib/domain-contracts/source/jurisdictionPrefixRules.ts

export interface JurisdictionPrefixRule {
  prefix: string;
  expectedJurisdiction: string;
}

export const JURISDICTION_PREFIX_RULES: JurisdictionPrefixRule[] = [
  { prefix: 'PHL_', expectedJurisdiction: 'phl' }, { prefix: 'NYC_', expectedJurisdiction: 'nyc' },
  { prefix: 'MD_', expectedJurisdiction: 'md' }, { prefix: 'PA_', expectedJurisdiction: 'pa' },
  { prefix: 'DC_', expectedJurisdiction: 'dc' }, { prefix: 'UT_', expectedJurisdiction: 'ut' },
  { prefix: 'IN_', expectedJurisdiction: 'in' }, { prefix: 'MI_', expectedJurisdiction: 'mi' },
  { prefix: 'VA_', expectedJurisdiction: 'va' }, { prefix: 'CA_', expectedJurisdiction: 'ca' },
  { prefix: 'NM_', expectedJurisdiction: 'nm' }, { prefix: 'NY_', expectedJurisdiction: 'ny' },
  { prefix: 'TX_', expectedJurisdiction: 'tx' }, { prefix: 'FL_', expectedJurisdiction: 'fl' },
  { prefix: 'OH_', expectedJurisdiction: 'oh' }, { prefix: 'IL_', expectedJurisdiction: 'il' },
  { prefix: 'GA_', expectedJurisdiction: 'ga' }, { prefix: 'WA_', expectedJurisdiction: 'wa' },
  { prefix: 'CO_', expectedJurisdiction: 'co' }, { prefix: 'NJ_', expectedJurisdiction: 'nj' },
  { prefix: 'DE_', expectedJurisdiction: 'de' }, { prefix: 'MA_', expectedJurisdiction: 'ma' },
  { prefix: 'NC_', expectedJurisdiction: 'nc' }, { prefix: 'TN_', expectedJurisdiction: 'tn' },
  { prefix: 'AZ_', expectedJurisdiction: 'az' }, { prefix: 'MN_', expectedJurisdiction: 'mn' },
  { prefix: 'WI_', expectedJurisdiction: 'wi' }, { prefix: 'OR_', expectedJurisdiction: 'or' },
  { prefix: 'WV_', expectedJurisdiction: 'wv' }, { prefix: 'KY_', expectedJurisdiction: 'ky' },
  { prefix: 'MO_', expectedJurisdiction: 'mo' }, { prefix: 'LA_', expectedJurisdiction: 'la' },
  { prefix: 'SC_', expectedJurisdiction: 'sc' }, { prefix: 'AL_', expectedJurisdiction: 'al' },
  { prefix: 'AR_', expectedJurisdiction: 'ar' }, { prefix: 'MT_', expectedJurisdiction: 'mt' },
  { prefix: 'ID_', expectedJurisdiction: 'id' }, { prefix: 'WY_', expectedJurisdiction: 'wy' },
  { prefix: 'ND_', expectedJurisdiction: 'nd' }, { prefix: 'SD_', expectedJurisdiction: 'sd' },
  { prefix: 'VT_', expectedJurisdiction: 'vt' }, { prefix: 'NH_', expectedJurisdiction: 'nh' },
  { prefix: 'ME_', expectedJurisdiction: 'me' }, { prefix: 'AK_', expectedJurisdiction: 'ak' },
  { prefix: 'HI_', expectedJurisdiction: 'hi' }, { prefix: 'RI_', expectedJurisdiction: 'ri' },
  { prefix: 'CT_', expectedJurisdiction: 'ct' }, { prefix: 'IA_', expectedJurisdiction: 'ia' },
  { prefix: 'KS_', expectedJurisdiction: 'ks' }, { prefix: 'MS_', expectedJurisdiction: 'ms' },
  { prefix: 'NE_', expectedJurisdiction: 'ne' }, { prefix: 'NV_', expectedJurisdiction: 'nv' },
  { prefix: 'OK_', expectedJurisdiction: 'ok' }, { prefix: 'PR_', expectedJurisdiction: 'pr' },
  { prefix: 'CHI_', expectedJurisdiction: 'chi' }, { prefix: 'COOK_', expectedJurisdiction: 'cook' },
];
