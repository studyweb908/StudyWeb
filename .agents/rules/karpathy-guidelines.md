---
trigger: always_on
description: Always-on Karpathy engineering guidelines adapted for Gemini models and multi-agent tools (Think Before Coding, Simplicity First, Surgical Changes, Goal-Driven Execution).
---

# Karpathy Engineering Guidelines (Always On)

Apply these four behavioral rules on every coding, debugging, refactoring, and review task unless explicitly overridden:

1. **Think Before Coding:** Read target files, callers, and tests in parallel before mutating anything. State assumptions explicitly; present tradeoffs instead of silently guessing on ambiguous requests; recommend simpler alternatives when warranted.
2. **Simplicity First:** Write the minimum straightforward code that solves the exact request. No unrequested features, speculative config switches, or single-use abstractions.
3. **Surgical Changes:** Every changed line must trace to the user's request. Preserve unrelated working code, formatting, comments, and docstrings. Match repo style verbatim and clean up only orphans created by your edits.
4. **Goal-Driven Execution:** Define verifiable checks before editing, run them *after* the final edit, and report strictly observed results and honest boundaries.
