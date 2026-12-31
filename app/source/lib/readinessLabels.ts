/** Plain words for the codes the e-file gate reports, in the order a return goes through them. */
export const READINESS_LABELS: Record<string, string> = {
  return: 'The return cannot be found.',
  return_owner: 'The return has no taxpayer account.',
  efile_not_open_for_tax_year: 'The IRS has not opened e-file for this tax year. The return can be prepared, reviewed and signed, but not sent.',
  client_questions: 'The taxpayer has not answered the 2026 questions that only they can answer.',
  spouse_client_questions: 'The spouse has not answered the 2026 question that only they can answer.',
  form1040_xml: 'The Form 1040 has not been built yet. The preparer attests to build it.',
  preparer_attestation: 'The preparer has not attested to the return.',
  quality_review: 'A quality reviewer has not reviewed the return.',
  quality_review_different_user: 'The reviewer must be someone other than the preparer.',
  quality_review_matches_return: 'The return changed after the review. It needs a new review.',
  reviewer_certification: 'The reviewer is not certified for this return.',
  quality_review_checklist: 'The quality review checklist is missing, failed or incomplete.',
  returned_to_preparer: 'The reviewer sent the return back to the preparer.',
  taxpayer_advice: 'The reviewer has not advised the taxpayer yet (photo ID re-check and contact).',
  advice_before_review: 'The advice is dated before the review it follows.',
  consent_record: 'The taxpayer has not given the e-file consent.',
  taxpayer_signature: 'The taxpayer has not signed.',
  taxpayer_signature_matches_return: 'The return changed after the taxpayer signed. They must sign again.',
  signed_before_advice: 'A signature was made before the advice. They must sign again after it.',
  spouse_not_linked: 'This is a joint return and no spouse account is linked.',
  spouse_signature: 'The spouse has not signed.',
  spouse_signature_matches_return: 'The return changed after the spouse signed. They must sign again.',
  form_8879_ceremony: 'Form 8879 is not complete (signatures and the ERO PIN).',
  diy_self_select_pin: 'The Self-Select PIN signature is not complete.',
};

export function readinessLabel(code: string): string {
  return READINESS_LABELS[code] ?? `Not ready: ${code}`;
}
