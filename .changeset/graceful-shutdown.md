---
"@nikelyh/metamorph": minor
"@nikelyh/infrastructure": minor
---

Graceful shutdown for long-running CLI commands. SIGINT/SIGTERM during `metamorph run` now marks the in-flight plan as failed, persists a `migration.interrupted` event, and closes the SQLite handle instead of leaving the run stuck "in progress" forever. `metamorph ui` ends SSE clients, drains the HTTP server, and flushes SQLite before exiting. A second signal (or a 5s cleanup timeout) force-exits so a hung teardown can never trap the user. `SQLiteStateStore` gains an idempotent `close()`.
