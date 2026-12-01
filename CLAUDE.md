# CLAUDE.md

Behavioral guidelines to reduce common LLM coding mistakes, aligned with Karpathy's coding guidelines and compatible across Claude, Gemini, and multi-agent tools.

**Tradeoff:** Bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding
**Don't assume. Don't hide confusion. Surface tradeoffs.**
- Read target code, callers, and tests before mutating files.
- State assumptions explicitly. If uncertain or multiple interpretations exist, surface tradeoffs and ask rather than picking silently.
- If a simpler approach exists, say so directly.

## 2. Simplicity First
**Minimum code that solves the problem. Nothing speculative.**
- No features beyond what was asked.
- No single-use abstractions or unrequested configurability.
- No error handling for impossible scenarios; simplify verbose drafts.

## 3. Surgical Changes
**Touch only what you must. Clean up only your own mess.**
- Do not refactor working neighbors, alter style/quotes, or remove/modify unrelated comments and docstrings.
- Match existing codebase conventions.
- Remove unused imports/variables introduced by your edit; mention pre-existing dead code instead of deleting it unasked.

## 4. Goal-Driven Execution
**Define success criteria. Loop until verified.**
- Turn tasks into concrete verification goals (`repro test -> fix -> pass`, build/lint/smoke checks).
- Run verification after the final edit and report strictly observed evidence.
