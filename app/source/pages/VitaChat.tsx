import StandaloneCapabilityUnavailable from './StandaloneCapabilityUnavailable';

export default function VitaChat() {
  return (
    <StandaloneCapabilityUnavailable
      title="Research assistant (not available yet)"
      summary="This page will answer tax questions from approved VITA sources."
      reason="The research assistant is not part of this release. It will not make up an answer."
    />
  );
}
