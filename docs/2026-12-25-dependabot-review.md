# Dependabot pull requests: review (2026-12-25)

Five single-package pull requests were open on 2026-12-25. All were built against main `8e8424e`, before the zod 4 change (pull request 16) and before the grouped Dependabot configuration (pull request 17). Check results are the six CI checks on each head commit. Nothing was merged or commented on.

| PR | Change | Kind | Checks | Risk | Recommendation |
| --- | --- | --- | --- | --- | --- |
| 11 | `@vitejs/plugin-react` 5.2.0 to 6.4.0 | major | build and test fail; typecheck, test-discovery, audit, secret-scan pass | High | Close. Revisit with a Vite 8 migration. |
| 12 | `@types/supertest` 6.0.3 to 7.2.1 | major (types) | all 6 pass | Low | Merge. |
| 13 | `@simplewebauthn/browser` 13.3.0 to 14.2.0 | major | all 6 pass | High | Hold, then close. Move browser and server together in a planned PR. |
| 14 | `typescript` 5.9.3 to 7.1.2 | major (toolchain) | typecheck, build and test fail; others pass | High | Close. Plan a TypeScript 7 migration. |
| 15 | `@types/react` 19.2.18 to 19.3.4 | minor | all 6 pass | Medium | Hold, then close. Replace with one manual PR for both React type packages. |

## Reasons

**11, plugin-react 6.** Version 6 declares `vite ^8.0.0` as a peer dependency. This repository uses Vite 7.3. The build and the test config fail on load with `ERR_PACKAGE_PATH_NOT_EXPORTED` for `./internal`. The package is used in `app/vite.config.ts` (`react()`). It moves with Vite 8, which is a toolchain migration.

**12, `@types/supertest` 7.** The runtime package `supertest` is already `^7.3.1`, so the types now match it. Dependencies of the types are `@types/superagent` 8 and `@types/methods`. Used in 15 test files, as types only, so nothing changes at run time. All checks pass.

**13, `@simplewebauthn/browser` 14.** The library has a browser half and a server half. This repository uses both (`@simplewebauthn/server` 13.3.3 in `app/server/identity/auth.ts`, the browser half in `app/source/lib/auth.tsx`). The 14.0.0 release notes list: minimum Node 22, new browser helpers (`sendSignal`, `browserSupportsPasskeys`, `getBrowserCapabilities`), and on the server a change where `generateRegistrationOptions()` prefers the ML-DSA-44 public key algorithm in runtimes that support it. That changes which credential types get registered, and the server stores and verifies them. CI passes because no test drives a real authenticator. Moving only the browser half would leave 14 and 13 paired. Move both halves together after a manual registration and sign-in test, and decide how stored credentials of the new type are kept. Passkeys guard staff sign-in, so this is not an automatic bump.

**14, TypeScript 7.1.2.** The compiler is now the native port. `pnpm typecheck` and `pnpm build` fail with `TS5102: Option 'baseUrl' has been removed` and `TS5090` in `app/tsconfig.server.json`. The test job fails on `tests/services/authRoutesInventory.test.ts`, which reads source through the compiler. One test file out of 76 fails. Every tool that loads the TypeScript JavaScript API (tsx, vitest transforms, type-aware linters) needs checking. Plan a migration pull request: remove `baseUrl`, replace the path mapping, then check the tools.

**15, `@types/react` 19.3.4.** The catalog pins `@types/react` to `~19.2.18` and `@types/react-dom` to `~19.2.7`, while the runtime `react` and `react-dom` are `^19.3.1`. Types 19.3 are the better match for the runtime, and the checks pass. The pull request moves only one of the two type packages, which leaves them out of step. Do both in one change, with `react`, after one build and test run.

## After the grouped configuration merges (pull request 17)

| PR | Status |
| --- | --- |
| 11 | Superseded. `@vitejs/plugin-react` and `vite` majors are now ignored. Close. |
| 12 | Not superseded. `@types/*` major updates still arrive as single pull requests. Merge it. |
| 13 | Superseded. `@simplewebauthn` majors are ignored. Close, and plan the pair migration. |
| 14 | Superseded. TypeScript majors are ignored. Close, and plan the migration. |
| 15 | Superseded. `@types/react` and `@types/react-dom` minors and majors are ignored. Close, and plan one PR for both. |

Merging 12 first is safe. Any pull request left open will conflict with `pnpm-lock.yaml` and `pnpm-workspace.yaml` once pull request 16 (zod 4) merges. Dependabot rebases on request.

## Not checked

- Passkey sign-in with a real authenticator on either version.
- Whether TypeScript 7 works with the other tools beyond the failures listed.
- Dependabot configuration errors, which GitHub reports only after pull request 17 merges.

## 2026-12-27 status update

| PR | Package | Live / PR state |
| --- | --- | --- |
| 12 | `@types/supertest` `^7.2.1` | Already on `^7.2.1` on `main`. |
| 15 | `@types/react` `~19.3.4` + `@types/react-dom` `~19.3.0` | Already upgraded together on `main`. |
| 13 | `@simplewebauthn/browser` `^14.2.0` + `@simplewebauthn/server` `^14.2.1` | Paired upgrade applied in `feat/verify-citations-webauthn14`, with `supportedAlgorithmIDs: [-7, -257]` pinned in `beginWebAuthnRegistration` (`app/server/identity/auth.ts`) to avoid v14's default ML-DSA-44 preference. Unit tests in `app/tests/identity/webauthnOptions.test.ts` cover registration options and ES256 authentication verification. Real authenticator passkey testing remains open. |
| 14 | `typescript` `~7.1.2` | Removed deprecated `baseUrl` from `app/tsconfig.json` (converted `paths` to `./shared/*` and `./source/*`). Trialing `typescript: ~7.1.2` passed `pnpm typecheck` and `pnpm build` (client + server), but failed `tests/services/authRoutesInventory.test.ts:12` with `TypeError: Cannot read properties of undefined (reading 'Latest')` on `ts.ScriptTarget.Latest`. Reverted `typescript` to `~5.9.3` (keeping `baseUrl` removed) until `authRoutesInventory.test.ts` is migrated off the JS compiler API. |
