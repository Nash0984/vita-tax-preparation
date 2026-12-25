/**
 * Shared XML generator types for federal and state tax form generators.
 *
 * Extracted here so that form1040XmlGenerator.service.ts,
 * form502XmlGenerator.service.ts, and any future generators (1040-X, 502X)
 * share a single definition rather than duplicating per-file.
 */

export interface ValidationError {
  field: string;
  message: string;
}
