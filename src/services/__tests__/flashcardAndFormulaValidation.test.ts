import { describe, it } from 'node:test';
import assert from 'node:assert';
import { buildScanNotesSystemPrompt, detectScanNotesOperationFromQuestion } from '../AITutorContextService';

// Test formula validator
function isLegitFormula(line: string): boolean {
  if (!line || typeof line !== "string") return false;
  const trimmed = line.replace(/^[-*•\d.)#]+\s*/, "").trim();
  if (trimmed.length < 3 || trimmed.length > 140) return false;

  if (/^\${1,2}[\s\S]+\${1,2}$/.test(trimmed) || /\\(frac|sqrt|sum|int|mathbf|mathrm|text|cdot|times)\{/.test(trimmed)) {
    return true;
  }

  const words = trimmed.toLowerCase().split(/[\s,;:()]+/);
  const commonProseWords = new Set([
    "the", "is", "are", "was", "were", "called", "breaks", "break", "down", "when",
    "which", "that", "this", "these", "those", "with", "from", "into", "about",
    "after", "before", "between", "through", "during", "without", "because",
    "therefore", "note", "chapter", "section", "definition", "meaning", "refer",
    "refers", "study", "material", "covers", "principles", "concepts", "key",
    "relationship", "important", "remember", "step", "steps", "problem", "solution"
  ]);
  const proseCount = words.filter((w) => commonProseWords.has(w)).length;
  if (proseCount >= 2) {
    return false;
  }

  const hasRelation = /[=≈≠≤≥→⇌↔]|->|-->|<->|<=>/.test(trimmed);
  const hasLatexSymbol = /\\[a-zA-Z]+/.test(trimmed);
  const hasSuperSub = /\^[\d{]|[A-Za-z0-9]_[A-Za-z0-9{]/.test(trimmed);
  const hasTrigOrMathFunc = /\b(sin|cos|tan|cot|sec|csc|log|ln|lim|det)\b/.test(trimmed);

  if (hasRelation) {
    const parts = trimmed.split(/[=≈≠≤≥→⇌↔]|->|-->|<->|<=>/);
    if (parts.length >= 2 && parts[0].trim().length > 0 && parts[1].trim().length > 0) {
      if (parts[0].split(/\s+/).length > 6 || parts[1].split(/\s+/).length > 8) {
        return false;
      }
      return true;
    }
  }

  if (hasLatexSymbol || hasSuperSub || hasTrigOrMathFunc) {
    return true;
  }

  return false;
}

console.log("=== RUNNING FLASHCARD & FORMULA VALIDATION TESTS ===");

// 1. False Positive Provention: Prose text with hyphens/slashes must NOT be classified as formulas
const proseSamples = [
  "e is called a - breaks down into individual components",
  "- Chapter 1 - Introduction to Biology",
  "The relationship between input and output / performance",
  "Key Relationship: refer to the primary definitions in Photosynthesis",
  "Notes: this is an important point to remember for the exam",
  "step 1 - mix the solution with water"
];

for (const sample of proseSamples) {
  const result = isLegitFormula(sample);
  assert.strictEqual(result, false, `Expected false for prose: "${sample}", got ${result}`);
  console.log(`✅ Correctly rejected prose line: "${sample}"`);
}

// 2. Genuine Formulas: Must be recognized
const formulaSamples = [
  "E = mc^2",
  "F = m * a",
  "v = u + at",
  "\\frac{1}{2}mv^2",
  "2H2 + O2 -> 2H2O",
  "y = mx + b",
  "a^2 + b^2 = c^2"
];

for (const formula of formulaSamples) {
  const result = isLegitFormula(formula);
  assert.strictEqual(result, true, `Expected true for formula: "${formula}", got ${result}`);
  console.log(`✅ Correctly identified valid formula: "${formula}"`);
}

// 3. Scan Notes System Prompt Truthfulness: Must prohibit hallucinated errors
const askPrompt = buildScanNotesSystemPrompt('ask', { userQuestion: 'What does this term mean?' });
assert(askPrompt.includes('NEVER fabricate mistakes, problems, or errors that do not exist'));
assert(askPrompt.includes('Do NOT critique the student or fabricate errors/mistakes'));
console.log("✅ Verified ask prompt enforces absolute truthfulness without unsolicited criticism.");

const spotMistakesPrompt = buildScanNotesSystemPrompt('spot_mistakes');
assert(spotMistakesPrompt.includes('DO NOT fabricate or invent errors when none exist'));
assert(spotMistakesPrompt.includes('Solution Verdict: Correct'));
console.log("✅ Verified spot_mistakes prompt strictly validates correct student work.");

console.log("\nALL TESTS PASSED SUCCESSFULLY! 🚀");
