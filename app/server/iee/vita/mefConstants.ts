/**
 * MeF (Modernized e-File) schema version constants — single source of truth.
 *
 * When the IRS publishes a new schema year, update MEF_SCHEMA_VERSION here.
 * Every downstream reference (XML generator, XSD path, tests) is derived
 * from this one value, so no other file needs to change.
 *
 * IRS MeF Schema releases:
 *   https://www.irs.gov/e-file-providers/modernized-e-file-mef-schema-and-business-rules
 */

export const MEF_SCHEMA_VERSION = '2024v1.0';

export const MEF_SCHEMA_YEAR = MEF_SCHEMA_VERSION.split('v')[0];

export const MEF_XSD_FILENAME = `efile-return-${MEF_SCHEMA_YEAR}.xsd`;

export const MEF_XSD_PATH = `integrations/state/schema/xsd/${MEF_XSD_FILENAME}`;
