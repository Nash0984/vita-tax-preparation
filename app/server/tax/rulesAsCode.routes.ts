import { Router } from 'express';
import { requireRole } from '../identity/rbac';
import {
  VITA_RULE_CATALOG,
  isVitaRuleType,
} from './authority/catalog/vita-rule-catalog';

const router = Router();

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
  return baseUrl && token ? { baseUrl, token } : null;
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
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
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

router.post('/rules/drafts', async (req, res, next) => {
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
});

router.post('/rules/drafts/:id/submit-review', async (req, res, next) => {
  try {
    const result = await forward(
      `/api/admin/rules-as-code/drafts/${req.params.id}/submit-review`,
      {
        method: 'POST',
      },
    );
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

router.post('/rules/drafts/:id/review', async (req, res, next) => {
  try {
    const result = await forward(
      `/api/admin/rules-as-code/drafts/${req.params.id}/review`,
      {
        method: 'POST',
        body: req.body,
      },
    );
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

export default router;
