# 0003 · Opaque session tokens instead of JWT

**Context.** The legacy admin used one shared password and a JWT stored in `localStorage`: readable by any injected script, and impossible to revoke before it expires.

**Decision.** Staff and customer sessions are 32-byte random tokens sent as `httpOnly`, `SameSite=Lax` cookies (`Secure` in production).

- Only the SHA-256 hash is stored in MongoDB, with a TTL index.
- Staff sessions: 12 h idle and 7-day absolute timeout; rotated on login; logout and password change revoke the user's other sessions.
- Unsafe requests also require `X-Requested-With: tally-app` and a matching `Origin` (CSRF).
- Passwords are hashed with `node:crypto` scrypt; the parameters are stored inside the hash string so they can be raised later.

**Consequences.** Sessions are revocable (lost phone, staff leaving). The cost is one indexed `_id` read per request. Nothing secret lives in browser storage.
