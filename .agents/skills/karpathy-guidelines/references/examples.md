# Concrete Examples — Karpathy Guidelines

Real-world before/after comparisons showing how these rules prevent common LLM coding mistakes.

---

## 1. Think Before Coding

### Hidden Assumptions
**Request:** "Add a feature to export user data"

- **Avoid (silent guesses):** Immediately writing code that exports `User.query.all()` into `users.json` and `users.csv` with hardcoded fields `['id', 'email', 'name']` without checking pagination, privacy fields, or whether the user wanted an API response, browser download, or background export.
- **Do instead:** Explicitly list key questions/assumptions first (Scope: all users vs. filtered? Delivery: browser download vs. API endpoint? Allowed fields?) and propose the simplest default before writing unrequested boilerplate.

### Ambiguous Performance Goals
**Request:** "Make the search faster"

- **Avoid:** Adding a 200-line LRU cache, async worker queue, and DB index migration without knowing whether latency, concurrency, or perceived UI responsiveness is the bottleneck.
- **Do instead:** Surface the 2-3 interpretations (query latency vs. throughput vs. progressive UI loading) with tradeoffs and measure first.

---

## 2. Simplicity First

### Over-Abstraction
**Request:** "Add a function to calculate discount"

- **Avoid:** Creating `DiscountStrategy` ABC, `PercentageDiscount`, `FixedDiscount`, `DiscountConfig` dataclass, and `DiscountCalculator` when only a percentage discount was requested.
- **Do instead:**
```python
def calculate_discount(amount: float, percent: float) -> float:
    return amount * (percent / 100)
```
Add abstractions only when a second concrete requirement actually arrives.

---

## 3. Surgical Changes

### Drive-By Refactoring & Style Drift
**Request:** "Fix the bug where empty emails crash the validator"

- **Avoid:** Rewriting untouched username checks, adding docstrings/type annotations nobody asked for, switching `''` to `""`, and tightening `@` domain rules beyond the reported bug.
- **Do instead:** Touch only the empty-email guard lines and preserve surrounding formatting, style, and logic verbatim.

---

## 4. Goal-Driven Execution

### Reproduction & Verification Loops
**Request:** "Sorting breaks when there are duplicate scores"

1. Write a targeted test with tied scores (`Alice: 100`, `Bob: 100`, `Charlie: 90`) and confirm it reproduces the failure.
2. Apply the minimal deterministic sort fix (`key=lambda x: (-x['score'], x['name'])`).
3. Re-run the test (and surrounding suite) *after* the last edit and report actual output.
