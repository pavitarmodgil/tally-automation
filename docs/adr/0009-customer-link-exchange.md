# 0009 · Single-exchange order links that become customer sessions

**Context.** Legacy order links were `/order/<phone>`: guessable, enumerable, and "one-time" in a way that locked customers out forever after their first order (audit C2, S4).

**Decision.**

- The bot or staff issue an OrderLink: 32 random bytes (base64url), stored only as a SHA-256 hash, valid 7 days, exchangeable once.
- `GET /o/<token>` never consumes it, because WhatsApp's link-preview crawler fetches links. The page's script POSTs the token to `/api/c/session`, which marks it used and sets a 30-day customer session cookie.
- A used token in a browser that already has that customer's session continues silently. Otherwise the customer sees a friendly page with a `wa.me` link to get a new one.
- Orders are unlimited; submits carry an idempotency key.

**Consequences.** Owning the WhatsApp number is the identity; retailers need no passwords. Staff can revoke all of a customer's sessions.
