import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import request from 'supertest';
import { expect } from 'vitest';
import type { createApp } from '../../../server/app';

const rpId = 'localhost';
const origin = 'http://localhost';
const password = 'a sufficiently long password';

type App = ReturnType<typeof createApp>;

/** Provision an authenticator fixture, then complete the actual password + WebAuthn routes. */
export async function verifiedAdmin(
  app: App,
  psql: string,
  adminUrl: string,
  username: string,
  userId: string,
  tenantId: string,
  loginPassword = password,
): Promise<request.SuperAgentTest> {
  return verifiedStaff(app, psql, adminUrl, username, userId, tenantId, 'admin', loginPassword);
}

/** Every staff role signs in with a password and then a passkey. */
export async function verifiedStaff(
  app: App,
  psql: string,
  adminUrl: string,
  username: string,
  userId: string,
  tenantId: string,
  role: string,
  loginPassword = password,
): Promise<request.SuperAgentTest> {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  if (!jwk.x || !jwk.y) throw new Error('Test authenticator has no public coordinates');
  const credentialId = Buffer.from(randomUUID()).toString('base64url');
  // COSE EC2 / ES256 public key. The verifier, not the fixture, checks the signature.
  const coseKey = Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    Buffer.from(jwk.x, 'base64url'),
    Buffer.from([0x22, 0x58, 0x20]),
    Buffer.from(jwk.y, 'base64url'),
  ]).toString('base64url');
  execFileSync(psql, [adminUrl, '-v', 'ON_ERROR_STOP=1', '-c', `
    INSERT INTO jawn_vita_efile_diy.vita_webauthn_credentials
      (id, user_id, tenant_id, credential_id, public_key, counter)
    VALUES ('${randomUUID()}', '${userId}', '${tenantId}', '${credentialId}', '${coseKey}', 0);
    UPDATE jawn_vita_efile_diy.users SET mfa_enrolled_at = COALESCE(mfa_enrolled_at, now())
      WHERE id = '${userId}';
  `], { stdio: 'ignore' });
  const counterBytes = Buffer.alloc(4);
  counterBytes.writeUInt32BE(1);

  const agent = request.agent(app);
  const login = await agent.post('/api/auth/login').send({ username, password: loginPassword });
  expect(login.status, JSON.stringify(login.body)).toBe(401);
  expect(login.body.error.code).toBe('MFA_REQUIRED');
  expect((await agent.get('/api/auth/me')).status).toBe(401);
  const options = await agent.get('/api/auth/mfa/authentication/options');
  expect(options.status, JSON.stringify(options.body)).toBe(200);
  expect(options.body.allowCredentials).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: credentialId }),
  ]));
  const clientDataJSON = Buffer.from(JSON.stringify({
    type: 'webauthn.get', challenge: options.body.challenge, origin,
  }));
  const authenticatorData = Buffer.concat([
    createHash('sha256').update(rpId).digest(),
    Buffer.from([0x05]), // user presence + user verification
    counterBytes,
  ]);
  const signature = sign('sha256', Buffer.concat([
    authenticatorData, createHash('sha256').update(clientDataJSON).digest(),
  ]), privateKey);
  const verified = await agent.post('/api/auth/mfa/authentication/verify').send({
    id: credentialId,
    rawId: credentialId,
    type: 'public-key',
    response: {
      clientDataJSON: clientDataJSON.toString('base64url'),
      authenticatorData: authenticatorData.toString('base64url'),
      signature: signature.toString('base64url'),
    },
    clientExtensionResults: {},
  });
  expect(verified.status, JSON.stringify(verified.body)).toBe(200);
  expect(verified.body.mfaVerified).toBe(true);
  const me = await agent.get('/api/auth/me');
  expect(me.status, JSON.stringify(me.body)).toBe(200);
  expect(me.body.user).toMatchObject({ id: userId, tenantId, role });
  return agent;
}

export function configureTestWebAuthn(): void {
  process.env.jawn_vita_efile_diy_webauthn_rp_id = rpId;
  process.env.jawn_vita_efile_diy_webauthn_origin = origin;
}