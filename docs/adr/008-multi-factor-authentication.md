# ADR-008: Multi-factor authentication with TOTP and recovery codes

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

Financial users handle sensitive configuration and must be able to protect their account with a second factor (portfolio requirement: multi-factor authentication). The factor must work without third-party services, be testable end to end, and fit the session model of [ADR-006](./006-authentication-sessions.md).

## Options considered

| Option               | Verdict                                                                                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SMS one-time codes   | Rejected: SIM-swap and interception risk, per-message cost, and an external dependency                                                                                                                              |
| Email one-time codes | Rejected as a second factor: the same mailbox already resets the password, so it adds nothing                                                                                                                       |
| **TOTP (RFC 6238)**  | **Chosen.** Works offline with any authenticator app, no vendor, fully testable with a controlled clock                                                                                                             |
| WebAuthn / passkeys  | Best phishing resistance, but needs browser APIs, relying-party configuration and a credential store. Planned as a later ADR; this design leaves room for it (a second factor type behind the same login challenge) |

## Decision

**Algorithm.** SHA-1, 6 digits, 30-second step (the combination every authenticator app supports), 160-bit random secrets. Verification accepts the current step and one neighbour (±30 s) to tolerate clock drift.

**Secret storage.** The secret is encrypted with AES-256-GCM (`SecretBox`) and bound to the owner's user id as authenticated data, so a ciphertext copied to another row fails. Setup stores it as _pending_; it becomes active only after the user proves they can generate a valid code (`enable`), so a half-finished enrollment can never lock someone out.

**Lifecycle (all re-authenticated).** `setup` requires the current password, `enable` requires a valid code, and `disable` and recovery-code regeneration require password **and** code. A stolen access token therefore cannot enroll an attacker's authenticator or switch MFA off. Enabling MFA revokes the account's _other_ sessions, because they were opened without the second factor.

**Login.** After a correct password on an MFA account, `POST /auth/login` returns `MFA_REQUIRED` with a 5-minute challenge token and opens **no session and sets no cookie**. The challenge is a JWT with its own audience (`fpp-mfa`), its own derived signing key and no `sid`, so it is useless as an access token and an access token is useless as a challenge. `POST /auth/mfa/verify` (code) or `POST /auth/mfa/recovery` (recovery code) completes the login.

**Replay.** The step of the last accepted code is stored and claimed with a conditional `UPDATE`, so a code works once even under concurrent submission.

**Lockout.** Wrong codes count on the same per-account counter as wrong passwords, and the counter resets only after a _complete_ login. Resetting it at the password stage would let an attacker who knows the password interleave correct passwords between code guesses and never lock.

**Recovery codes.** Ten single-use codes of 60 bits (12 characters from an alphabet without look-alikes), shown once at enable time and stored only as SHA-256 hashes. A code is claimed atomically. Regenerating replaces all ten.

**Password reset keeps MFA.** Resetting a password proves access to a mailbox, not to the second factor, so the next login still requires it.

## Consequences

- Enrollment cannot strand a user, and no component can enable, disable or bypass MFA with only a stolen access token.
- A new table, `mfa_recovery_codes`, stores recovery code hashes.
- The login response becomes a union (`AUTHENTICATED` or `MFA_REQUIRED`).

## Trade-offs accepted

- SHA-1 TOTP is the compatibility choice; the algorithm weakness (collision resistance) does not affect HMAC use.
- A user who loses both the device and the recovery codes cannot self-recover. Only a platform administrator can reset MFA, which belongs to the platform-administration step; until then this is a documented limitation.
- Recovery-code use is audited but does not yet email the owner.
