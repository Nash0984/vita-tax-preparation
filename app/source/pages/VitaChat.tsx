import { Helmet } from 'react-helmet-async';
import { Alert } from '../components/ui-lite';
import ApprovedAnswerSearch from '../components/ApprovedAnswerSearch';

export default function VitaChat() {
  return (
    <>
      <Helmet>
        <title>Ask a question - VITA Tax Filing</title>
      </Helmet>
      <h1 className="page-title">Ask a question</h1>
      <Alert tone="info" title="Approved answers only">
        <p>
          This page looks for your question in the list of approved answers and shows the match with its IRS
          source. It does not write new answers. If nothing matches, it tells you so.
        </p>
      </Alert>
      <ApprovedAnswerSearch
        label="Your question"
        noMatch="Try different words, or ask a VITA volunteer or the site coordinator."
      />
    </>
  );
}
