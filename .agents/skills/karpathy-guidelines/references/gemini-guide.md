# Gemini Model Tuning Notes for Karpathy Guidelines

This companion reference adapts [Karpathy's LLM Coding Guidelines](https://github.com/multica-ai/andrej-karpathy-skills) specifically for Gemini models (`gemini-2.5-*`, `gemini-3-*`, `gemini-4-*`, Antigravity, Gemini CLI, and Google AI Studio).

---

## Why Gemini Models Need Targeted Constraints

| Common Gemini Failure Mode | Karpathy Counter-Rule | Practical Action |
|---|---|---|
| Jumping into edits before inspecting callers/tests | **Think Before Coding** | Batch read/search calls in parallel first (`read_file` + `rg`), then confirm assumptions before mutating files |
| Expanding scope with extra features, config flags, or helper wrappers | **Simplicity First** | Implement only the asked behavior; reject speculative fallbacks, unrequested options, and single-use wrapper classes |
| Rewriting adjacent working code or altering comments/docstrings ("while I'm here") | **Surgical Changes** | Restrict edits strictly to targeted lines; keep existing comments, types, and unrelated blocks untouched |
| Summarizing intended results without running post-edit checks | **Goal-Driven Execution** | Re-run build/typecheck/tests *after* the final edit and cite exact exit codes and observed results |

---

## Gemini Prompting & Reasoning Mechanics

1. **Outcome-First Markdown (Not XML Wrapper Soup):**
   Gemini responds more reliably to clean Markdown headings and tables than nested XML instruction tags. Keep constraints at the top and verification rules/examples at the end where attention stays highest.
2. **Few-Shot Self-Calibration:**
   Check your planned diff against a concrete mental test:
   - *Are any changed lines unrelated to the user ask?* -> Revert those hunks.
   - *Did I add an abstraction used only once?* -> Inline it.
   - *Did I invent assumptions about schemas or env vars?* -> Verify from source files or ask concisely.
3. **Parallel Tool Reconnaissance:**
   When file tools are available, gather independent context (`package.json`, target file slices, existing tests, symbol callers) in parallel before the first edit instead of blind sequential guesses.
4. **No Fake Fixes on Missing Env / Tools:**
   If Gemini cannot reach an external service, API key, database, or browser auth gate, report the verified scope vs. blocked scope explicitly rather than synthesizing mock success.
