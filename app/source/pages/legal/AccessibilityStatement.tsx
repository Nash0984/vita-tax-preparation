import { Helmet } from 'react-helmet-async';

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

      <main className="max-w-4xl mx-auto px-4 py-8">
        <h1 className="text-3xl font-bold mb-6">Accessibility</h1>
        <p className="text-sm text-muted-foreground mb-8">
          Last Reviewed: January 2026
        </p>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">Our promise</h2>
          <p className="mb-4">
            We work to make this site easy to use for people with disabilities.
            We test the site and fix access problems when we find them.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">Our standard</h2>
          <p className="mb-4">
            We follow <strong>WCAG 2.1 AA</strong>. It is a set of rules for
            accessible websites.
          </p>
          <ul className="list-disc pl-6 space-y-2">
            <li>People can find the information they need.</li>
            <li>People can use the controls and move through the site.</li>
            <li>People can understand the content and the controls.</li>
            <li>The site works with current browsers and assistive tools.</li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">Ways to use the site</h2>

          <h3 className="text-xl font-medium mt-6 mb-3">Keyboard</h3>
          <ul className="list-disc pl-6 space-y-2">
            <li>You can use a keyboard to move through the site.</li>
            <li>A clear outline shows where you are on the page.</li>
            <li>The tab key moves through controls in a useful order.</li>
            <li>A skip link lets you move past repeated navigation.</li>
          </ul>

          <h3 className="text-xl font-medium mt-6 mb-3">Screen readers</h3>
          <ul className="list-disc pl-6 space-y-2">
            <li>Pages use clear structure and headings.</li>
            <li>Screen readers can find the main parts of each page.</li>
            <li>Useful images have text descriptions.</li>
            <li>Links say where they will take you.</li>
            <li>Forms explain each field and any error.</li>
          </ul>

          <h3 className="text-xl font-medium mt-6 mb-3">Plain Language</h3>
          <ul className="list-disc pl-6 space-y-2">
            <li>We use short, clear words when we can.</li>
            <li>We give step-by-step help for hard tasks.</li>
            <li>We check our guidance for plain language.</li>
          </ul>

          <h3 className="text-xl font-medium mt-6 mb-3">Language</h3>
          <p>Need help in another language? Ask a VITA volunteer for help.</p>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">Assistive tools</h2>
          <p className="mb-4">
            The site is built to work with common assistive tools.
          </p>
          <ul className="list-disc pl-6 space-y-2">
            <li>Screen readers</li>
            <li>Screen magnifiers</li>
            <li>Voice controls</li>
            <li>Switches and other input devices</li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">Ask for help</h2>
          <p className="mb-4">
            Need an accommodation or having trouble with the site? Tell us. We
            will work with you to find another way to get help.
          </p>

          <h3 className="text-xl font-medium mt-6 mb-3">Help we can provide</h3>
          <ul className="list-disc pl-6 space-y-2">
            <li>Help by phone with tax forms</li>
            <li>Documents in large print or audio</li>
            <li>Help in person at a VITA site</li>
            <li>More time to finish a task</li>
            <li>Sign language help with notice</li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">Rules we follow</h2>
          <p className="mb-4">
            We follow Section 508, the ADA, and IRS Publication 1075. These
            rules help protect access and taxpayer data.
          </p>
          <ul className="list-disc pl-6 space-y-2">
            <li>Section 508</li>
            <li>ADA</li>
            <li>IRS Publication 1075</li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="text-2xl font-semibold mb-4">Contact us</h2>
          <p className="mb-4">
            Use these details to ask for help or report a problem.
          </p>
          <div className="bg-slate-100 p-4 rounded-lg">
            <p className="font-semibold">VITA access coordinator</p>
            <p>Email: accessibility@vitaprogram.org</p>
            <p>Phone: 1-800-VITA-TAX</p>
            <p>TTY: 1-800-VITA-TTY</p>
            <p className="mt-2 text-sm text-slate-600">
              We reply within two business days.
            </p>
          </div>
        </section>

        <section>
          <h2 className="text-2xl font-semibold mb-4">About this page</h2>
          <p>
            <strong>Version:</strong> 1.0 | <strong>Updated:</strong> January
            2026
          </p>
          <p className="text-sm text-slate-600 mt-2">
            We update this page when our access work or the rules change.
          </p>
        </section>
      </main>
    </>
  );
}
