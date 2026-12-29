import { Router } from 'express';
import { audit } from '../compliance/audit';
import { requireRole } from '../identity/rbac';
import {
  VITA_RULE_CATALOG,
  isVitaRuleType,
} from './authority/catalog/vita-rule-catalog';

const router = Router();
const DRAFT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

function isLocalhostHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1';
}

router.use(requireRole('vita_site_coordinator', 'admin'));

router.get('/rules/catalog', (_req, res) => {
  res.json({
    ownerProduct: 'jawn_vita_efile_diy',
    domain: 'tax',
    programCode: 'VITA',
    jurisdictionCodes: ['US', 'US-MD'],
    ruleTypes: VITA_RULE_CATALOG,
    note: 'Tax year is applicability metadata; it is not the complete VITA rule catalog.',
  });
});

function contractConfig(): { baseUrl: string; token: string } | null {
  const baseUrl = process.env.JAWN_API_RULES_CONTRACT_URL?.trim().replace(
    /\/+$/,
    '',
  );
  const token = process.env.JAWN_API_RULES_CONTRACT_TOKEN?.trim();
  if (!baseUrl || !token) return null;
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalhostHost(parsed.hostname))) {
    throw Object.assign(
      new Error('JAWN_API_RULES_CONTRACT_URL must use HTTPS outside localhost.'),
      { statusCode: 503, code: 'RULES_CONTRACT_INSECURE_URL', expose: false },
    );
  }
  return { baseUrl, token };
}

async function forward(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown } = {},
): Promise<{ status: number; body: unknown }> {
  const config = contractConfig();
  if (!config) {
    return {
      status: 503,
      body: {
        error: {
          code: 'RULES_CONTRACT_NOT_CONFIGURED',
          message:
            'jawn_vita_efile_diy requires JAWN_API_RULES_CONTRACT_URL and JAWN_API_RULES_CONTRACT_TOKEN before rule drafts can be read or changed.',
        },
      },
    };
  }
  const response = await fetch(`${config.baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${config.token}`,
      'Content-Type': 'application/json',
      'X-Jawn-Product': 'jawn_vita_efile_diy',
    },
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  if (response.status >= 300 && response.status < 400) {
    void response.body?.cancel();
    return {
      status: 502,
      body: {
        error: {
          code: 'RULES_CONTRACT_REDIRECT_REJECTED',
          message: 'Upstream rules service returned an unexpected redirect.',
        },
      },
    };
  }
  const body = await response
    .json()
    .catch(() => ({ error: { message: 'Invalid upstream response' } }));
  return { status: response.status, body };
}

router.get('/rules/drafts', async (req, res, next) => {
  try {
    const query = new URLSearchParams({ domain: 'tax' });
    if (typeof req.query.status === 'string')
      query.set('status', req.query.status);
    const result = await forward(
      `/api/admin/rules-as-code/drafts?${query.toString()}`,
    );
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

router.post(
  '/rules/drafts',
  audit('VITA_RULES_DRAFT_CREATE', 'rules_draft'),
  async (req, res, next) => {
    try {
      const body = req.body as Record<string, unknown>;
      const ruleType = typeof body.ruleType === 'string' ? body.ruleType : '';
      if (!isVitaRuleType(ruleType)) {
        res.status(400).json({
          error: {
            code: 'UNSUPPORTED_VITA_RULE_TYPE',
            message: 'Choose a rule family from the VITA rule catalog.',
          },
        });
        return;
      }
      const result = await forward('/api/admin/rules-as-code/drafts', {
        method: 'POST',
        body: {
          ...body,
          domain: 'tax',
          ownerProduct: 'jawn_vita_efile_diy',
          programCode: 'VITA',
          ruleType,
          ruleSet: body.ruleSet ?? ruleType,
        },
      });
      res.status(result.status).json(result.body);
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  '/rules/drafts/:id/submit-review',
  audit('VITA_RULES_DRAFT_SUBMIT', 'rules_draft'),
  async (req, res, next) => {
    try {
      const id = String(req.params.id ?? '');
      if (!DRAFT_ID_RE.test(id)) {
        res.status(400).json({
          error: {
            code: 'INVALID_DRAFT_ID',
            message: 'Draft identifier is invalid.',
          },
        });
        return;
      }
      const result = await forward(
        `/api/admin/rules-as-code/drafts/${encodeURIComponent(id)}/submit-review`,
        {
          method: 'POST',
        },
      );
      res.status(result.status).json(result.body);
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  '/rules/drafts/:id/review',
  audit('VITA_RULES_DRAFT_REVIEW', 'rules_draft'),
  async (req, res, next) => {
    try {
      const id = String(req.params.id ?? '');
      if (!DRAFT_ID_RE.test(id)) {
        res.status(400).json({
          error: {
            code: 'INVALID_DRAFT_ID',
            message: 'Draft identifier is invalid.',
          },
        });
        return;
      }
      const result = await forward(
        `/api/admin/rules-as-code/drafts/${encodeURIComponent(id)}/review`,
        {
          method: 'POST',
          body: req.body,
        },
      );
      res.status(result.status).json(result.body);
    } catch (error) {
      next(error);
    }
  },
);

export default router;
