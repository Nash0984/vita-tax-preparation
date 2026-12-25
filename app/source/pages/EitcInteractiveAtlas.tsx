import StandaloneCapabilityUnavailable from './StandaloneCapabilityUnavailable';

export default function EitcInteractiveAtlas() {
  return (
    <StandaloneCapabilityUnavailable
      title="EITC reference (not available yet)"
      summary="This page will show Earned Income Tax Credit (EITC) rules for the tax year."
      reason="The EITC rules for this tax year are not loaded here, so no out-of-date rules are shown."
      nextStep="Use IRS Publication 596 and Publication 4012, or ask your quality reviewer."
    />
  );
}
