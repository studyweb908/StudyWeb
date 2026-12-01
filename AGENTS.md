# Engineering Guidelines (Karpathy Guidelines — Universal Agent Rules)

Always active on every task in this repository across Antigravity, T3 Code, OpenAI Codex, OpenCode, Copilot, Aider, Gemini CLI, and other `AGENTS.md`-aware tools.

**Tradeoff:** Bias toward caution, simplicity, and minimal verified diffs over speed. For trivial typo/one-line fixes, use light judgment.

## 1. Think Before Coding
- Read the target files, callers, and tests in parallel before editing. Never assume signatures or schemas.
- State assumptions explicitly; present tradeoffs instead of guessing silently when ambiguity changes behavior.
- Recommend simpler native solutions when an ask is overengineered.

## 2. Simplicity First
- Write the minimum clean code solving the exact request—no unrequested features, config knobs, single-use abstractions, or speculative fallbacks.
- If an implementation feels bloated, rewrite it simpler before finishing.

## 3. Surgical Changes
- Every changed line must trace directly to the user's request.
- Do NOT touch unrelated formatting, working neighbors, or unrelated existing comments/docstrings. Match existing code conventions.
- Clean up only unused imports/variables created by your own edit; mention pre-existing dead code instead of removing it unasked.

## 4. Goal-Driven Execution
- Define verifiable checks (`reproduce -> fix -> verify`, `typecheck`, `build`, test suite, HTTP smoke check) before editing.
- Re-run checks after the final edit and report exact observed output; explicitly disclose anything not executed or externally blocked.

Skill references & Google AI Studio system prompt: [`.agents/skills/karpathy-guidelines/SKILL.md`](./.agents/skills/karpathy-guidelines/SKILL.md).
