---
"@nikelyh/metamorph": patch
---

feat(lab): record run provenance in lab metrics — metamorph version (resolved from the spawned CLI's manifest), target framework, and mock flag are persisted per benchmark run, and token/cost totals recorded by the CLI are aggregated into metrics.db, so real runs produce comparable cost data across versions
