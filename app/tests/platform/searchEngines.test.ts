import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { hideFromSearchEngines, searchEnginesAllowed } from '../../server/platform/searchEngines';

function build(env: NodeJS.ProcessEnv) {
  const app = express();
  app.use(hideFromSearchEngines(() => env));
  app.get('/', (_req, res) => res.send('home'));
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  return app;
}

describe('hiding the site from search engines', () => {
  it('sends noindex on every answer when the setting is unset', async () => {
    for (const path of ['/', '/api/health', '/missing']) {
      const res = await request(build({})).get(path);
      expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    }
  });

  it('serves a robots.txt that allows crawling, so crawlers read the noindex header', async () => {
    const res = await request(build({})).get('/robots.txt');
    expect(res.status).toBe(200);
    expect(res.text).toBe('User-agent: *\nAllow: /\n');
    expect(res.text).not.toContain('Disallow');
  });

  it('stays hidden for any value other than yes', async () => {
    for (const value of ['', 'true', 'YES', 'no', '1']) {
      expect(searchEnginesAllowed({ ALLOW_SEARCH_ENGINES: value })).toBe(false);
      const res = await request(build({ ALLOW_SEARCH_ENGINES: value })).get('/');
      expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    }
  });

  it('adds nothing when ALLOW_SEARCH_ENGINES=yes', async () => {
    const env = { ALLOW_SEARCH_ENGINES: 'yes' };
    expect(searchEnginesAllowed(env)).toBe(true);
    const res = await request(build(env)).get('/');
    expect(res.headers['x-robots-tag']).toBeUndefined();
    const robots = await request(build(env)).get('/robots.txt');
    expect(robots.status).toBe(404);
  });
});
