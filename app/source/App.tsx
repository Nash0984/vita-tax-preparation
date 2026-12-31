import type { ReactNode } from 'react';
import { useRouter, matchPath } from './lib/router';
import { hasRole, useAuth } from './lib/auth';
import { Spinner, Alert, Button } from './components/ui-lite';
import { Link } from './lib/router';
import Layout from './components/Layout';
import ErrorBoundary from './components/ErrorBoundary';
import Login from './pages/Login';
import InitialAdminSetup from './pages/InitialAdminSetup';
import JoinWithInvitation from './pages/JoinWithInvitation';
import InviteAccounts from './pages/InviteAccounts';
import TaxpayerDashboard from './pages/TaxpayerDashboard';
import VitaIntake from './pages/VitaIntake';
import ConsentSignature from './pages/ConsentSignature';
import Form8879Sign from './pages/Form8879Sign';
import ClientQuestions from './pages/ClientQuestions';
import PrepareQueue from './pages/PrepareQueue';
import AssignIntakes from './pages/AssignIntakes';
import PrepareReturn from './pages/PrepareReturn';
import DiyPrepareReturn from './pages/DiyPrepareReturn';
import ReviewReturn from './pages/ReviewReturn';
import ConsentToUse from './pages/ConsentToUse';
import ConsentToDisclose from './pages/ConsentToDisclose';
import ReviewQueue from './pages/ReviewQueue';
import VitaKnowledgeBase from './pages/VitaKnowledgeBase';
import VitaKnowledgeAssistant from './pages/VitaKnowledgeAssistant';
import VitaRulesAdmin from './pages/VitaRulesAdmin';
import VitaDocuments from './pages/VitaDocuments';
import VitaCalculator from './pages/VitaCalculator';
import PaEstimate from './pages/PaEstimate';
import VitaSiteAdmin from './pages/VitaSiteAdmin';
import VitaOnboarding from './pages/VitaOnboarding';
import EFileDashboard from './pages/EFileDashboard';
import CarryforwardLookup from './pages/CarryforwardLookup';
import VitaCounselorAssistant from './pages/VitaCounselorAssistant';
import VitaChat from './pages/VitaChat';
import EitcInteractiveAtlas from './pages/EitcInteractiveAtlas';
import AccessibilityStatement from './pages/legal/AccessibilityStatement';
import PostFilingDashboard from './pages/post-filing/Dashboard';
import PostFilingCaseDetail from './pages/post-filing/CaseDetail';

/** Wrap a page that requires the user to be signed in. */
function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const { navigate } = useRouter();
  if (loading) return <Spinner label="Loading" />;
  if (!user) {
    return (
      <Alert tone="info" title="Please sign in">
        <p>You need to sign in to view this page.</p>
        <Button onClick={() => navigate('/login')}>Go to sign in</Button>
      </Alert>
    );
  }
  return <>{children}</>;
}

function RequireRole({
  roles,
  children,
}: {
  roles: string[];
  children: ReactNode;
}) {
  const { user } = useAuth();
  if (!hasRole(user, roles)) {
    return (
      <Alert tone="warning" title="Role-specific access required">
        <p>Your current VITA role does not permit this workflow.</p>
      </Alert>
    );
  }
  return <>{children}</>;
}

function NotFound() {
  return (
    <Alert tone="warning" title="Page not found">
      <p>We could not find that page.</p>
      <Link to="/dashboard">Go to my taxes</Link>
    </Alert>
  );
}

const STAFF_ROLES = [
  'vita_preparer',
  'vita_quality_reviewer',
  'vita_site_coordinator',
  'admin',
];
const CARRYFORWARD_ROLES = [
  'vita_preparer',
  'vita_site_coordinator',
  'admin',
];
const COORDINATOR_ROLES = ['vita_site_coordinator', 'admin'];

/** Pages anyone can open without signing in. */
const PUBLIC_PAGES: Record<string, () => ReactNode> = {
  '/login': () => <Login />,
  '/initial-admin': () => <InitialAdminSetup />,
  '/join': () => <JoinWithInvitation />,
  '/accessibility': () => <AccessibilityStatement />,
  '/help': () => <VitaKnowledgeBase />,
};

/**
 * Signed-in pages by exact path. `roles` mirrors the server guard for the
 * page's main endpoint; no `roles` means any signed-in user.
 */
const SIGNED_IN_PAGES: Record<
  string,
  { page: () => ReactNode; roles?: string[] }
> = {
  '/dashboard': { page: () => <TaxpayerDashboard /> },
  '/intake': { page: () => <VitaIntake /> },
  '/documents': { page: () => <VitaDocuments /> },
  '/prepare': { page: () => <PrepareQueue />, roles: STAFF_ROLES },
  '/carryforward': { page: () => <CarryforwardLookup />, roles: CARRYFORWARD_ROLES },
  '/assign': { page: () => <AssignIntakes />, roles: ['vita_site_coordinator', 'admin'] },
  '/calculator': { page: () => <VitaCalculator />, roles: STAFF_ROLES },
  '/pa-estimate': { page: () => <PaEstimate />, roles: STAFF_ROLES },
  // IRC 7216 consents. The server accepts only the taxpayer who owns the
  // return, so the screens are for the taxpayer role.
  '/consent-to-use': { page: () => <ConsentToUse />, roles: ['taxpayer'] },
  '/consent-to-disclose': {
    page: () => <ConsentToDisclose />,
    roles: ['taxpayer'],
  },
  '/quality-review': { page: () => <ReviewQueue /> },
  '/site-admin': { page: () => <VitaSiteAdmin />, roles: COORDINATOR_ROLES },
  '/onboarding': { page: () => <VitaOnboarding />, roles: COORDINATOR_ROLES },
  '/efile': { page: () => <EFileDashboard />, roles: STAFF_ROLES },
  '/counselor': { page: () => <VitaCounselorAssistant /> },
  '/chat': { page: () => <VitaChat /> },
  '/knowledge': { page: () => <VitaKnowledgeAssistant /> },
  '/eitc-reference': { page: () => <EitcInteractiveAtlas /> },
  '/post-filing': { page: () => <PostFilingDashboard /> },
  '/admin/rules': { page: () => <VitaRulesAdmin /> },
  '/invite': { page: () => <InviteAccounts />, roles: ['admin'] },
};

function SignedInPage({
  page,
  roles,
}: {
  page: () => ReactNode;
  roles?: string[];
}) {
  return (
    <RequireAuth>
      {roles ? <RequireRole roles={roles}>{page()}</RequireRole> : page()}
    </RequireAuth>
  );
}

/** Pages whose path carries an id. */
function PathWithIdRoutes({ path }: { path: string }) {
  const consentMatch = matchPath('/consent/:id', path);
  if (consentMatch) {
    // POST /api/consent and the taxpayer signature accept only the taxpayer
    // who owns the return.
    return (
      <SignedInPage
        roles={['taxpayer']}
        page={() => <ConsentSignature returnId={consentMatch.params.id} />}
      />
    );
  }
  const prepareMatch = matchPath('/prepare/:id', path);
  if (prepareMatch) {
    return (
      <SignedInPage
        roles={STAFF_ROLES}
        page={() => <PrepareReturn intakeId={prepareMatch.params.id} />}
      />
    );
  }
  const diyMatch = matchPath('/diy/:id', path);
  if (diyMatch) {
    return (
      <SignedInPage
        roles={['taxpayer']}
        page={() => <DiyPrepareReturn intakeId={diyMatch.params.id} />}
      />
    );
  }
  const paReturnMatch = matchPath('/pa-return/:id', path);
  if (paReturnMatch) {
    return (
      <SignedInPage
        roles={STAFF_ROLES}
        page={() => <PaEstimate returnId={paReturnMatch.params.id} />}
      />
    );
  }
  const reviewMatch = matchPath('/review/:id', path);
  if (reviewMatch) {
    return (
      <SignedInPage
        roles={['vita_quality_reviewer', 'vita_site_coordinator', 'admin']}
        page={() => <ReviewReturn returnId={reviewMatch.params.id} />}
      />
    );
  }
  const form8879Match = matchPath('/form8879/:id', path);
  if (form8879Match) {
    return (
      <SignedInPage page={() => <Form8879Sign returnId={form8879Match.params.id} />} />
    );
  }
  const clientQuestionsMatch = matchPath('/client-questions/:id', path);
  if (clientQuestionsMatch) {
    return (
      <SignedInPage
        roles={['taxpayer']}
        page={() => <ClientQuestions returnId={clientQuestionsMatch.params.id} />}
      />
    );
  }
  const caseMatch = matchPath('/post-filing/:id', path);
  if (caseMatch) {
    return (
      <SignedInPage
        page={() => <PostFilingCaseDetail id={caseMatch.params.id} />}
      />
    );
  }
  return <NotFound />;
}

function Routes({ pathname }: { pathname: string }) {
  const { user, loading } = useAuth();

  const publicPage = PUBLIC_PAGES[pathname];
  if (publicPage) return <>{publicPage()}</>;

  // Landing: send signed-in users to their role's home workspace, others to sign in.
  if (pathname === '/' || pathname === '') {
    if (loading) return <Spinner label="Loading" />;
    if (!user) return <Login />;
    if (hasRole(user, ['vita_site_coordinator', 'admin'])) return <SignedInPage page={() => <VitaSiteAdmin />} />;
    if (hasRole(user, ['vita_quality_reviewer'])) return <SignedInPage page={() => <ReviewQueue />} />;
    if (hasRole(user, ['vita_preparer'])) return <SignedInPage page={() => <PrepareQueue />} />;
    return <SignedInPage page={() => <TaxpayerDashboard />} />;
  }

  const signedIn = SIGNED_IN_PAGES[pathname];
  if (signedIn) return <SignedInPage {...signedIn} />;
  // The key starts the page afresh for each id. Without it, going from one household's address
  // straight to another's keeps the first one's return, and a save would overwrite it.
  return <PathWithIdRoutes key={pathname} path={pathname} />;
}

export default function App() {
  const { path } = useRouter();
  const pathname = path.split('?')[0] || '/';
  return (
    <Layout>
      <ErrorBoundary key={pathname}>
        <Routes pathname={pathname} />
      </ErrorBoundary>
    </Layout>
  );
}
