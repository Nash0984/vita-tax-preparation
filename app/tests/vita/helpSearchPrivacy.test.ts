import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createHelpSearchRouter } from '../../server/help/helpSearch.routes';
import { PERSONAL_DETAILS_MESSAGE } from '../../shared/privacy';

function app() {
  const server = express();
  server.use('/api/vita', createHelpSearchRouter());
  return server;
}
const search = (q: string) => request(app()).get('/api/vita/search').query({ q });

describe('GET /api/vita/search personal details', () => {
  it.each([
    ['SSN', 'my number is 900-70-1234'],
    ['nine digits', '900701234'],
    ['EIN', 'employer 12-3456789'],
    ['email', 'ask pat@example.org'],
    ['phone', 'call (555) 123-4567'],
  ])('refuses %s with its own code and message', async (_label, q) => {
    const res = await search(q);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PERSONAL_DETAILS');
    expect(res.body.error.message).toBe(PERSONAL_DETAILS_MESSAGE);
    expect(res.headers['cache-control']).toBeUndefined();
  });

  it('does not echo the text in the response', async () => {
    const res = await search('my number is 900-70-1234');
    expect(JSON.stringify(res.body)).not.toContain('900-70-1234');
    expect(JSON.stringify(res.body)).not.toContain('900701234');
  });

  it('still answers an ordinary question', async () => {
    const res = await search('earned income credit');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.results)).toBe(true);
  });

  it('keeps the other validation errors on their own code', async () => {
    const res = await request(app()).get('/api/vita/search');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_INPUT');
  });
});
