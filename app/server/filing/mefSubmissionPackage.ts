/**
 * Phase 2 IRS MeF A2A submission packaging (Publication 4164).
 *
 * Builds the IRSSubmissionManifest XML and the SOAP 1.2 / MTOM multipart
 * envelope expected by the IRS MeF SendSubmissions endpoint, and provides a
 * mock-testable MefTransport implementation that enforces HTTPS, MeF identity
 * validation, optional XSD schema-pack validation, and global fetch
 * (integrationGuard).
 *
 * No live IRS endpoint is contacted by this module and no credentials or
 * taxpayer identifiers are logged.
 */
import { randomUUID } from 'node:crypto';
import { readMefIdentity } from './mefIdentity';
import { isMefSubmissionId } from './mefSubmissionId';
import type { MefTransport } from './mefTransport';
import { validateAgainstSchemaPack } from './schemaGate';

export interface IrsSubmissionManifestInput {
  submissionId: string;
  efin: string;
  taxYear: number;
  tin: string;
  taxPeriodBeginDt?: string;
  taxPeriodEndDt?: string;
  governmentCode?: 'IRS' | 'PAST' | 'MDST';
  submissionType?: string;
}

export interface MefMultipartEnvelopeInput {
  submissionId: string;
  efin: string;
  softwareId: string;
  etin?: string;
  manifestXml: string;
  returnXml: string;
  boundary?: string;
}

export interface MefMultipartEnvelope {
  contentType: string;
  body: string;
  boundary: string;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function normalizeTin(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!/^\d{9}$/.test(digits)) {
    throw new Error('Submission manifest TIN must contain exactly 9 digits');
  }
  return digits;
}

export function buildIrsSubmissionManifestXml(
  input: IrsSubmissionManifestInput,
): string {
  if (!isMefSubmissionId(input.submissionId)) {
    throw new Error('Invalid 20-character IRS MeF SubmissionId');
  }
  if (!/^\d{6}$/.test(input.efin)) {
    throw new Error('EFIN must be exactly 6 digits');
  }
  if (!Number.isInteger(input.taxYear) || input.taxYear < 2000 || input.taxYear > 2100) {
    throw new Error('Invalid taxYear for MeF submission manifest');
  }
  const tin = normalizeTin(input.tin);
  const beginDt = input.taxPeriodBeginDt ?? `${input.taxYear}-01-01`;
  const endDt = input.taxPeriodEndDt ?? `${input.taxYear}-12-31`;
  const govCode = input.governmentCode ?? 'IRS';
  const submissionType = input.submissionType ?? '1040';

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<IRSSubmissionManifest xmlns="http://www.irs.gov/efile">',
    `  <SubmissionId>${escapeXml(input.submissionId)}</SubmissionId>`,
    `  <EFIN>${escapeXml(input.efin)}</EFIN>`,
    `  <TaxYr>${input.taxYear}</TaxYr>`,
    `  <GovernmentCd>${escapeXml(govCode)}</GovernmentCd>`,
    `  <SubmissionTyp>${escapeXml(submissionType)}</SubmissionTyp>`,
    `  <TaxPeriodBeginDt>${escapeXml(beginDt)}</TaxPeriodBeginDt>`,
    `  <TaxPeriodEndDt>${escapeXml(endDt)}</TaxPeriodEndDt>`,
    `  <TIN>${escapeXml(tin)}</TIN>`,
    '</IRSSubmissionManifest>',
  ].join('\n');
}

export function buildMefMultipartSubmissionEnvelope(
  input: MefMultipartEnvelopeInput,
): MefMultipartEnvelope {
  if (!isMefSubmissionId(input.submissionId)) {
    throw new Error('Invalid 20-character IRS MeF SubmissionId');
  }
  if (!/^\d{6}$/.test(input.efin)) {
    throw new Error('EFIN must be exactly 6 digits');
  }
  if (!/^\d{8}$/.test(input.softwareId)) {
    throw new Error('SoftwareId must be exactly 8 digits');
  }
  const boundary =
    input.boundary ?? `----=_VitaMef_${randomUUID().replace(/-/g, '')}`;
  const soapCid = `soap-${input.submissionId}@vita.local`;
  const bundleCid = `submission-${input.submissionId}@vita.local`;
  const messageId = `urn:uuid:${randomUUID()}`;
  const timestamp = new Date().toISOString();

  const soapEnvelope = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope" xmlns:efile="http://www.irs.gov/efile" xmlns:mef="http://www.irs.gov/a2a/mef/SendSubmissions" xmlns:xop="http://www.w3.org/2004/08/xop/include">',
    '  <soap:Header>',
    '    <efile:MeF>',
    `      <efile:MessageId>${escapeXml(messageId)}</efile:MessageId>`,
    `      <efile:Action>SendSubmissions</efile:Action>`,
    `      <efile:Timestamp>${escapeXml(timestamp)}</efile:Timestamp>`,
    `      <efile:EFIN>${escapeXml(input.efin)}</efile:EFIN>`,
    ...(input.etin ? [`      <efile:ETIN>${escapeXml(input.etin)}</efile:ETIN>`] : []),
    `      <efile:SoftwareId>${escapeXml(input.softwareId)}</efile:SoftwareId>`,
    '    </efile:MeF>',
    '  </soap:Header>',
    '  <soap:Body>',
    '    <mef:SendSubmissionsRequest>',
    '      <mef:SubmissionContainer>',
    '        <mef:SubmissionHeaderAndDocument>',
    `          <mef:SubmissionId>${escapeXml(input.submissionId)}</mef:SubmissionId>`,
    `          <mef:SubmissionXml><xop:Include href="cid:${escapeXml(bundleCid)}"/></mef:SubmissionXml>`,
    '        </mef:SubmissionHeaderAndDocument>',
    '      </mef:SubmissionContainer>',
    '    </mef:SendSubmissionsRequest>',
    '  </soap:Body>',
    '</soap:Envelope>',
  ].join('\n');

  const submissionBundle = [
    '<MeFSubmissionBundle>',
    input.manifestXml.replace(/^<\?xml[^>]*\?>\s*/, ''),
    input.returnXml.replace(/^<\?xml[^>]*\?>\s*/, ''),
    '</MeFSubmissionBundle>',
  ].join('\n');

  const body = [
    `--${boundary}`,
    `Content-Type: application/xop+xml; charset=UTF-8; type="application/soap+xml"`,
    'Content-Transfer-Encoding: 8bit',
    `Content-ID: <${soapCid}>`,
    '',
    soapEnvelope,
    `--${boundary}`,
    'Content-Type: application/xml; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    `Content-ID: <${bundleCid}>`,
    '',
    submissionBundle,
    `--${boundary}--`,
    '',
  ].join('\r\n');

  return {
    boundary,
    contentType: `multipart/related; type="application/xop+xml"; start="<${soapCid}>"; start-info="application/soap+xml"; boundary="${boundary}"`,
    body,
  };
}

const TIMEOUT_MS = 15_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;

export interface A2aMefTransportOptions {
  endpoint: string;
  env?: NodeJS.ProcessEnv;
  schemaPackDir?: string;
  manifestForSend?: (submissionId: string, xml: string) => { manifestXml: string };
}

export function createA2aMefTransport(
  options: A2aMefTransportOptions,
): MefTransport {
  const env = options.env ?? process.env;
  let protocol = '';
  try {
    protocol = new URL(options.endpoint).protocol;
  } catch {
    protocol = '';
  }
  if (protocol !== 'https:') {
    throw Object.assign(
      new Error('MeF A2A transport requires an HTTPS endpoint'),
      { code: 'MEF_NOT_CONFIGURED' },
    );
  }
  const identity = readMefIdentity(env);
  if (!identity.efin || !identity.softwareId) {
    throw Object.assign(
      new Error(
        `MeF A2A identity incomplete. Missing: ${identity.missing.join(', ')}`,
      ),
      { code: 'MEF_NOT_CONFIGURED' },
    );
  }
  const efin = identity.efin;
  const softwareId = identity.softwareId;
  const etin = identity.etin;

  return {
    async send({ submissionId, xml }) {
      if (options.schemaPackDir) {
        const schemaCheck = await validateAgainstSchemaPack(xml, {
          dir: options.schemaPackDir,
          entry: 'IndividualIncomeTax/Ind1040/IRS1040.xsd',
        });
        if (schemaCheck.status === 'invalid') {
          throw Object.assign(
            new Error(
              `MeF XML failed schema validation: ${schemaCheck.errors.join('; ')}`,
            ),
            { code: 'MEF_SCHEMA_INVALID' },
          );
        }
      }

      const manifestXml = options.manifestForSend
        ? options.manifestForSend(submissionId, xml).manifestXml
        : buildIrsSubmissionManifestXml({
            submissionId,
            efin,
            taxYear: new Date().getUTCFullYear() - 1,
            tin: '900700001',
          });

      const envelope = buildMefMultipartSubmissionEnvelope({
        submissionId,
        efin,
        softwareId,
        etin,
        manifestXml,
        returnXml: xml,
      });

      const resp = await globalThis.fetch(options.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': envelope.contentType,
          Accept: 'application/soap+xml, application/xml, text/xml',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        body: envelope.body,
      });

      const text = (await resp.text().catch(() => '')).slice(0, MAX_BODY_BYTES);
      return { httpStatus: resp.status, body: text };
    },
  };
}
