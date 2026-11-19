# 0002 · Native MongoDB driver with a thin repository layer

**Context.** The legacy app used Mongoose. It carried a critical prototype-pollution advisory, hid queries behind model magic, and buffered requests for 10 s when the database was down. Existing data lives on MongoDB Atlas.

**Decision.** Keep MongoDB (the Atlas free tier is a good host) and use the official `mongodb` driver.

- Each collection gets a small repository module with explicit queries and explicit indexes; documents are validated with Zod at the API boundary.
- Multi-document invariants (invoice number + order + outbox job) use transactions, so a replica set is required. Atlas clusters are replica sets; tests use `MongoMemoryReplSet`.
- The database name is new (`tally_automation`), so the legacy database is never touched.
- Driver timeouts: server selection 5 s, connect 5 s, socket 20 s. The readiness ping is raced against a 2 s timer. (Driver 7 deprecates the client-level `timeoutMS` option, so it is not used.)

**Consequences.** Every query path is visible and indexed. No ORM upgrade treadmill. Schema evolution is handled in code (defaults on read) and by the idempotent migration tool.
