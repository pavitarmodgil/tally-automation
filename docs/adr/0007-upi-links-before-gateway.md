# 0007 · UPI links and staff confirmation before a payment gateway

**Context.** Retailers already pay by UPI. A gateway adds KYC, fees and settlement delays, and is a paid outside service.

**Decision.** v1 builds standard `upi://pay` links (business VPA, payee name, amount, `tn` = invoice number or "Balance") and QR codes. A customer can tap "I've paid" and enter a UTR; that creates a *pending* receipt that staff confirm. A payment is never assumed. A `PaymentProvider` interface leaves room for a gateway later.

**Consequences.** No fees, no onboarding. Confirmation is manual. Some UPI apps restrict amount-prefilled links to personal VPAs or block them for unverified merchants, so the docs recommend a business/merchant VPA and testing with the owner's own phone first.
