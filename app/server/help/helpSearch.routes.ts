/**
 * Public help search: GET /api/vita/search?q=...
 *
 * Data handled: the search words a visitor types and public help text from
 * shared/helpQuestions.ts. The route reads no database table, writes no audit
 * row and never logs the query, so no personal data is stored.
 * Access: public. server/app.ts mounts this router before the sign-in guarded
 * routers. express-rate-limit 8.6.2 limits each client address.
 *
 * @see https://github.com/express-rate-limit/express-rate-limit/blob/main/docs/reference/configuration.mdx
 */

import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { containsPersonalDetails, PERSONAL_DETAILS_MESSAGE } from '@shared/privacy';
import {
  COMMON_QUESTIONS,
  HELP_SEARCH_MAX_LENGTH,
  searchHelpQuestions,
} from '@shared/helpQuestions';

/** Searches allowed per client address in each window. */
export const HELP_SEARCH_LIMIT = 30;
/** Length of one rate-limit window, in milliseconds (1 minute). */
export const HELP_SEARCH_WINDOW_MS = 60_000;

const HTTP_BAD_REQUEST = 400;
const HTTP_TOO_MANY_REQUESTS = 429;

const helpSearchQuery = z.object({
  q: z
    .string({
      error: issue =>
        issue.input === undefined
          ? 'Type a question to search.'
          : 'Type one question to search.',
    })
    .trim()
    .min(1, 'Type a question to search.')
    .max(
      HELP_SEARCH_MAX_LENGTH,
      `Use ${HELP_SEARCH_MAX_LENGTH} characters or fewer.`,
    )
    .refine(value => !containsPersonalDetails(value), {
      error: PERSONAL_DETAILS_MESSAGE,
    }),
});

/**
 * Build a new help search router. Each call gets its own rate-limit store, so
 * every app instance (and every test app) counts requests on its own.
 */
export function createHelpSearchRouter(): Router {
  const router = Router();
  const limiter = rateLimit({
    windowMs: HELP_SEARCH_WINDOW_MS,
    limit: HELP_SEARCH_LIMIT,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req: Request, res: Response) => {
      res.status(HTTP_TOO_MANY_REQUESTS).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many searches. Wait one minute, then try again.',
          requestId: req.requestId,
        },
      });
    },
  });

  router.get('/search', limiter, (req: Request, res: Response) => {
    const parsed = helpSearchQuery.safeParse(req.query);
    if (!parsed.success) {
      const message =
        parsed.error.issues[0]?.message ?? 'Type a question to search.';
      res.status(HTTP_BAD_REQUEST).json({
        error: {
          code:
            message === PERSONAL_DETAILS_MESSAGE
              ? 'PERSONAL_DETAILS'
              : 'INVALID_INPUT',
          message,
          requestId: req.requestId,
        },
      });
      return;
    }
    const results = searchHelpQuestions(parsed.data.q, COMMON_QUESTIONS).map(
      ({ id, title, summary, url }) => ({
        id,
        title,
        summary,
        url: url ?? null,
      }),
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ results });
  });

  return router;
}

export default createHelpSearchRouter;
