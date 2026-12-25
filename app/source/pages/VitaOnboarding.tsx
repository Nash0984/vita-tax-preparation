import StandaloneCapabilityUnavailable from './StandaloneCapabilityUnavailable';

export default function VitaOnboarding() {
  return (
    <StandaloneCapabilityUnavailable
      title="Volunteer onboarding (not available yet)"
      summary="This page will set up new volunteers with the right role."
      reason="Volunteer accounts and sign-in setup are not part of this release. Record volunteer certifications on Site coordinator dashboard, Certifications tab."
      nextStep="Do not enter passwords on this page. Ask your VITA site coordinator."
    />
  );
}
