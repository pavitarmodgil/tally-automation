# 0010 · Deterministic text-order parser before any LLM

**Context.** Retailers type orders like "10 kulfi 5 fries" or "dhai peti kulfi". An LLM could parse these, but it costs money per call, needs a network, and is non-deterministic.

**Decision.** A deterministic parser in `packages/core` handles:

- digits plus English and transliterated Hindi/Punjabi number words, and fractions (dedh, dhai, sawa, paune)
- pack words via each item's pack size
- aliases and fuzzy matching (Damerau-Levenshtein), with ties broken toward items the customer ordered before

Its output is never auto-placed: the customer confirms a pre-filled cart. An `OrderParser` interface allows an optional LLM parser later, off by default and tested only with mocks.

**Consequences.** Zero marginal cost, offline-testable (40+ realistic messages in the test table), predictable. Unusual phrasing falls back to "please use the link".
