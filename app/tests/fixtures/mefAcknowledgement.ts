/** A synthetic Form 1040 acknowledgement with the fields in efileAttachments.xsd. */
export function mefAcknowledgement(
  id: string,
  status: 'Accepted' | 'Rejected' | 'Exception' = 'Accepted',
  rejectCode = 'R0000-902',
  rejectReason = 'Duplicate SSN',
): string {
  const errors = status === 'Rejected'
    ? `<ValidationErrorList errorCnt="1"><ValidationErrorGrp errorId="1">
        <DocumentId>IRS1040</DocumentId><ErrorCategoryCd>Data Mismatch</ErrorCategoryCd>
        <ErrorMessageTxt>${rejectReason}</ErrorMessageTxt><RuleNum>${rejectCode}</RuleNum>
        <SeverityCd>Reject</SeverityCd></ValidationErrorGrp></ValidationErrorList>`
    : '';
  return `<Acknowledgement xmlns="http://www.irs.gov/efile">
    <SubmissionId>${id}</SubmissionId><EFIN>${id.slice(0, 6)}</EFIN><TaxYr>2025</TaxYr>
    <ExtndGovernmentCd>IRS</ExtndGovernmentCd><SubmissionTyp>1040</SubmissionTyp>
    <ExtndSubmissionCategoryCd>IND</ExtndSubmissionCategoryCd>
    <AcceptanceStatusTxt>${status}</AcceptanceStatusTxt>
    <ContainedAlertsInd>false</ContainedAlertsInd><StatusDt>2026-04-01</StatusDt>${errors}
  </Acknowledgement>`;
}
