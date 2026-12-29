import { Helmet } from 'react-helmet-async';
import { Card } from '../../components/ui-lite';

export default function AccessibilityStatement() {
  return (
    <>
      <Helmet>
        <title>Accessibility | VITA Tax Filing</title>
        <meta
          name="description"
          content="Learn how VITA Tax Filing supports accessible use and how to get help."
        />
      </Helmet>

      <div className="stack">
        <div>
          <h1 className="page-title">Accessibility</h1>
          <p className="muted">Last Reviewed: January 2026</p>
        </div>

        <Card title="Our promise">
          <p>
            We work to make this site easy to use for people with disabilities.
            We test the site and fix access problems when we find them.
          </p>
        </Card>

        <Card title="Our standard">
          <p>
            We follow <strong>WCAG 2.1 AA</strong>. It is a set of rules for
            accessible websites.
          </p>
          <ul>
            <li>People can find the information they need.</li>
            <li>People can use the controls and move through the site.</li>
            <li>People can understand the content and the controls.</li>
            <li>The site works with current browsers and assistive tools.</li>
          </ul>
        </Card>

        <Card title="Ways to use the site">
          <h3>Keyboard</h3>
          <ul>
            <li>You can use a keyboard to move through the site.</li>
            <li>A clear outline shows where you are on the page.</li>
            <li>The tab key moves through controls in a useful order.</li>
            <li>A skip link lets you move past repeated navigation.</li>
          </ul>

          <h3>Screen readers</h3>
          <ul>
            <li>Pages use clear structure and headings.</li>
            <li>Screen readers can find the main parts of each page.</li>
            <li>Useful images have text descriptions.</li>
            <li>Links say where they will take you.</li>
            <li>Forms explain each field and any error.</li>
          </ul>

          <h3>Plain Language</h3>
          <ul>
            <li>We use short, clear words when we can.</li>
            <li>We give step-by-step help for hard tasks.</li>
            <li>We check our guidance for plain language.</li>
          </ul>

          <h3>Language</h3>
          <p>Need help in another language? Ask a VITA volunteer for help.</p>
        </Card>

        <Card title="Assistive tools">
          <p>
            The site is built to work with common assistive tools.
          </p>
          <ul>
            <li>Screen readers</li>
            <li>Screen magnifiers</li>
            <li>Voice controls</li>
            <li>Switches and other input devices</li>
          </ul>
        </Card>

        <Card title="Ask for help">
          <p>
            Need an accommodation or having trouble with the site? Tell us. We
            will work with you to find another way to get help.
          </p>

          <h3>Help we can provide</h3>
          <ul>
            <li>Help by phone with tax forms</li>
            <li>Documents in large print or audio</li>
            <li>Help in person at a VITA site</li>
            <li>More time to finish a task</li>
            <li>Sign language help with notice</li>
          </ul>
        </Card>

        <Card title="Rules we follow">
          <p>
            We follow Section 508, the ADA, and IRS Publication 1075. These
            rules help protect access and taxpayer data.
          </p>
          <ul>
            <li>Section 508</li>
            <li>ADA</li>
            <li>IRS Publication 1075</li>
          </ul>
        </Card>

        <Card title="Contact us">
          <p>
            Use these details to ask for help or report a problem.
          </p>
          <div className="ui-alert ui-alert-info">
            <p className="ui-alert-title">VITA access coordinator</p>
            <p style={{ margin: '0.25rem 0' }}>Email: accessibility@vitaprogram.org</p>
            <p style={{ margin: '0.25rem 0' }}>Phone: 1-800-VITA-TAX</p>
            <p style={{ margin: '0.25rem 0' }}>TTY: 1-800-VITA-TTY</p>
            <p className="muted" style={{ margin: '0.5rem 0 0' }}>
              We reply within two business days.
            </p>
          </div>
        </Card>

        <Card title="About this page">
          <p>
            <strong>Version:</strong> 1.0 | <strong>Updated:</strong> January
            2026
          </p>
          <p className="muted">
            We update this page when our access work or the rules change.
          </p>
        </Card>
      </div>
    </>
  );
}
