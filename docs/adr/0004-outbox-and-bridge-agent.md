# 0004 · Outbox + bridge agent for Tally sync

**Context.** TallyPrime's HTTP server runs on the distributor's Windows PC with no authentication; exposing it to the internet (as the ngrok setup effectively did) is unsafe. The legacy "Send to Tally" button pushed synchronously and could create duplicate vouchers on a double click (check-then-act race, audit C4).

**Decision.**

- Approving an order allocates the invoice number and inserts a `sales` job into an outbox (`syncJobs`) in the same transaction. Confirming a receipt queues a `receipt` job. Nothing talks to Tally from a user request.
- A bridge agent on the Tally PC polls `/api/bridge/claim` over outbound HTTPS, atomically claims jobs (`findOneAndUpdate`, 2-minute lease), posts the XML to Tally on the LAN, and reports the outcome.
- A lease that expires without a report marks the job `unknown`. Before re-posting it, the bridge asks Tally whether a voucher with that number already exists.
- `TALLY_TRANSPORT=direct` runs the same loop in-process when the API itself runs on the Tally PC.

**Consequences.** Exactly-once in practice: one claim per job, and an existence check covers the crash window. Customers can order while the Tally PC is off; Tally being offline is a normal state, not an error. The cost is eventual consistency: sync happens within seconds of approval when the PC is on.
