/**
 * Body of a submit or retry answer. A refusal keeps the fields clients already
 * read (success, errors, classification) and adds the standard `error` object,
 * so a screen can show the reason instead of a generic failure.
 */
export interface EfileResultLike {
  success: boolean;
  errors?: string[];
  classification?: string;
  [key: string]: unknown;
}

export function efileResultBody<T extends EfileResultLike>(
  result: T,
  requestId: string | undefined,
): T & { error?: { code: string; message: string; requestId: string | undefined } } {
  if (result.success) return result;
  if (result.classification === 'not_configured') {
    return {
      ...result,
      error: {
        code: 'IRS_TRANSMISSION_OFF',
        message: 'IRS transmission is off in this build. The return is signed and ready. Nothing was sent.',
        requestId,
      },
    };
  }
  if (result.errors?.includes('missing_requirement:efile_not_open_for_tax_year')) {
    return {
      ...result,
      error: {
        code: 'TAX_YEAR_NOT_OPEN',
        message: 'The IRS has not opened e-file for this tax year. The return stays here. Nothing was sent.',
        requestId,
      },
    };
  }
  return {
    ...result,
    error: { code: 'EFILE_REFUSED', message: result.errors?.[0] ?? 'The return could not be queued.', requestId },
  };
}
