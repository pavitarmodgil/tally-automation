# 0006 · WhatsApp direct on Meta's Cloud API

**Context.** Twilio was a middleman that added its own per-message fee, and its webhook was not signature-checked (audit C3).

**Decision.**

- A small typed client on `fetch` talks to `graph.facebook.com/{version}/{phone-number-id}/messages` with a system-user token. No Meta SDK: the API is plain HTTPS/JSON.
- Webhooks are verified with `X-Hub-Signature-256`: HMAC-SHA256 of the raw body with the app secret, compared in constant time; mismatch → 403.
- The Graph version is configurable (`WHATSAPP_GRAPH_VERSION`); the default is recorded in `docs/WHATSAPP.md`.
- An in-memory simulator implements the same interface for dev, demo and all tests.
- Twilio can return as an optional adapter behind the same interface.

**Consequences.** One fewer vendor and fee. The owner must complete Meta Business verification, register a number, and get utility templates approved (see `docs/WHATSAPP.md`).
