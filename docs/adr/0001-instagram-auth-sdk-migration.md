# ADR-0001: Instagram authentication engine migration

- Status: Accepted — keep the current engine with explicit diagnostics; do not silently replace it
- Date: 2026-12-05
- Scope: Nexora Instagram CLI

## Context

The current application depends on `instagram-private-api@1.46.1`.

The upstream source currently defines:
- `APP_VERSION = 222.0.0.13.114`
- `APP_VERSION_CODE = 350696709`
- `AccountRepository.login()` submits to `POST /api/v1/accounts/login/`
- When the password-encryption public key is absent, `AccountRepository.login()` calls `qe.syncLoginExperiments()`

Sources:
- https://github.com/dilame/instagram-private-api/blob/master/src/core/constants.ts
- https://github.com/dilame/instagram-private-api/blob/master/src/repositories/account.repository.ts
- https://github.com/dilame/instagram-private-api/blob/master/src/repositories/launcher.repository.ts

Nexora's guarded launcher bootstrap avoids the obsolete QE key-fetch fallback, but it does not update the SDK's legacy login endpoint or its embedded app identity. Therefore, a successful `launcher/sync` probe is not evidence that an account login will succeed.

## Candidate

`igflare` is a newer TypeScript client documented as using Instagram's current Android CAA/Bloks login flow. Its first published release is `0.1.0`, dated 2026-11-12, and its documentation states a Node.js 22 minimum.

Sources:
- https://github.com/MatheusOliveira-dev/igflare
- https://matheusoliveira-dev.github.io/igflare/guide/authentication
- https://matheusoliveira-dev.github.io/igflare/guide/migrating
- https://matheusoliveira-dev.github.io/igflare/changelog

The migration guide states that sessions serialized by `instagram-private-api` cannot be loaded by igflare. The APIs and result/error contracts also differ.

## Decision

Do not replace the SDK in this maintenance release.

A safe migration must be treated as a dedicated compatibility project:
1. Introduce a separate authentication/session adapter while preserving old session files as read-only backups.
2. Port session restore, profile/search, media metadata, download handoff, and video publishing to the new client.
3. Add contract tests for every adapter and verify that no secret/session data enters Git.
4. Run a single live login and read-only account check on the user's own device before enabling the new engine by default.
5. Keep rollback to the previous code and session backup until the new engine has passed the live acceptance test.

## Current operational rule

Use `node src/cli.js auth diagnose` for offline SDK inspection. Use `node src/cli.js auth diagnose --probe` for one unauthenticated launcher key request. A probe does not log in. Do not repeat failed logins in a loop; complete any Instagram checkpoint through the official app/site.
