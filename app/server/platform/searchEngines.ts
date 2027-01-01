/**
 * Keeps this site out of search results until the owner allows search engines.
 *
 * Hidden is the default, and any value other than ALLOW_SEARCH_ENGINES=yes keeps it hidden.
 * Turn it on only once the app can file returns: the public pages say it helps
 * people prepare and e-file, and until then a search result would promise what it
 * cannot do yet (owner decision, Jan 1, 2027).
 *
 * Every answer carries `X-Robots-Tag: noindex, nofollow`. robots.txt allows crawling
 * on purpose: a crawler that robots.txt turns away never reads the noindex header,
 * and a page it cannot read can still be listed from links elsewhere. Source:
 * https://developers.google.com/search/docs/crawling-indexing/block-indexing
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';

export function searchEnginesAllowed(env: NodeJS.ProcessEnv): boolean {
  return env.ALLOW_SEARCH_ENGINES === 'yes';
}

export function hideFromSearchEngines(
  env: () => NodeJS.ProcessEnv = () => process.env,
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (searchEnginesAllowed(env())) return next();
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if ((req.method === 'GET' || req.method === 'HEAD') && req.path === '/robots.txt') {
      res.type('text/plain').send('User-agent: *\nAllow: /\n');
      return;
    }
    next();
  };
}
