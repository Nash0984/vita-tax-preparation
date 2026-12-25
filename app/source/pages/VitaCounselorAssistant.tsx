import StandaloneCapabilityUnavailable from './StandaloneCapabilityUnavailable';

export default function VitaCounselorAssistant() {
  return (
    <StandaloneCapabilityUnavailable
      title="Preparer help (not available yet)"
      summary="This page will give preparers guidance from current, reviewed VITA material."
      reason="The VITA reference material is not connected here. No unreviewed advice is shown."
    />
  );
}
