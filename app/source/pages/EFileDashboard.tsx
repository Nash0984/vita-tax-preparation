import StandaloneCapabilityUnavailable from './StandaloneCapabilityUnavailable';

export default function EFileDashboard() {
  return (
    <StandaloneCapabilityUnavailable
      title="E-file status (not available yet)"
      summary="This page will show the IRS e-file status of each return."
      reason="This status page is not built yet."
      nextStep="See each return's status on Quality review and e-file. This page is not proof that the IRS accepted a return."
    />
  );
}
