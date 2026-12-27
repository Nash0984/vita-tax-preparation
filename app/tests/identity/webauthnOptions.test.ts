import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import {
  generateRegistrationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { describe, expect, it } from 'vitest';

describe('@simplewebauthn/server v14 compatibility', () => {
  it('requests standard ES256 and RS256 algorithms when pinned', async () => {
    const options = await generateRegistrationOptions({
      rpName: 'VITA E-File',
      rpID: 'localhost',
      userName: 'preparer',
      userID: new TextEncoder().encode('user-1'),
      timeout: 60_000,
      attestationType: 'none',
      supportedAlgorithmIDs: [-7, -257],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });

    expect(options.pubKeyCredParams.map((p) => p.alg)).toEqual([-7, -257]);
  });

  it('verifies an ES256 authentication response with user verification', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = publicKey.export({ format: 'jwk' });
    if (!jwk.x || !jwk.y) throw new Error('Missing JWK coordinates');
    const credentialId = Buffer.from(randomUUID()).toString('base64url');
    const coseKey = Buffer.concat([
      Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
      Buffer.from(jwk.x, 'base64url'),
      Buffer.from([0x22, 0x58, 0x20]),
      Buffer.from(jwk.y, 'base64url'),
    ]);
    const challenge = Buffer.from(randomUUID()).toString('base64url');
    const rpID = 'localhost';
    const origin = 'http://localhost';
    const clientDataJSON = Buffer.from(JSON.stringify({
      type: 'webauthn.get',
      challenge,
      origin,
    }));
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(1);
    const authenticatorData = Buffer.concat([
      createHash('sha256').update(rpID).digest(),
      Buffer.from([0x05]),
      counter,
    ]);
    const signature = sign('sha256', Buffer.concat([
      authenticatorData,
      createHash('sha256').update(clientDataJSON).digest(),
    ]), privateKey);

    const result = await verifyAuthenticationResponse({
      response: {
        id: credentialId,
        rawId: credentialId,
        type: 'public-key',
        response: {
          clientDataJSON: clientDataJSON.toString('base64url'),
          authenticatorData: authenticatorData.toString('base64url'),
          signature: signature.toString('base64url'),
        },
        clientExtensionResults: {},
      },
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: credentialId,
        publicKey: new Uint8Array(coseKey),
        counter: 0,
      },
    });

    expect(result.verified).toBe(true);
    expect(result.authenticationInfo.newCounter).toBe(1);
  });
});
