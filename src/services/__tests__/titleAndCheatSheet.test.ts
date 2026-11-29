import {
  cleanNotebookLMTitle,
  deriveAcademicTitleFromContent,
  isRawSystemFilename,
  isRawUrlOrPlaceholderTitle,
  getNotebookLMDisplayTitle
} from '../../utils/notebookTitle';

console.log('==========================================================');
console.log('STUDYWEB — FILE NAMING & CHEAT SHEET LOGIC TEST SUITE');
console.log('==========================================================\n');

let passCount = 0;
let failCount = 0;

function assert(description: string, condition: boolean, detail?: string) {
  if (condition) {
    console.log(`✅ PASS: ${description}`);
    passCount++;
  } else {
    console.error(`❌ FAIL: ${description}${detail ? ` -> ${detail}` : ''}`);
    failCount++;
  }
}

// Test 1: isRawSystemFilename recognizes camera, scanner and timestamp patterns
assert(
  '1. isRawSystemFilename flags camera, scanner, and timestamp filenames',
  isRawSystemFilename('IMG_20261129_091522.jpg') &&
  isRawSystemFilename('scan_001.pdf') &&
  isRawSystemFilename('PXL_20261129.jpg') &&
  isRawSystemFilename('WhatsApp Image 2026-11-29.jpeg') &&
  !isRawSystemFilename('Photosynthesis and Cellular Respiration.pdf')
);

// Test 2: cleanNotebookLMTitle strips unnecessary filler prefixes
const title1 = cleanNotebookLMTitle('Notes on Photosynthesis and Cellular Respiration');
assert(
  '2. cleanNotebookLMTitle strips "Notes on..."',
  title1 === 'Photosynthesis and Cellular Respiration',
  `got "${title1}"`
);

const title2 = cleanNotebookLMTitle('Scanned Notes on Newton\'s Laws of Motion (Nov 29, 07:36 AM)');
assert(
  '3. cleanNotebookLMTitle strips "Scanned Notes on..." and trailing timestamp',
  title2 === 'Newton\'s Laws of Motion',
  `got "${title2}"`
);

const title3 = cleanNotebookLMTitle('Lecture Notes: Organic Reaction Mechanisms');
assert(
  '4. cleanNotebookLMTitle strips "Lecture Notes:"',
  title3 === 'Organic Reaction Mechanisms',
  `got "${title3}"`
);

const title4 = cleanNotebookLMTitle('Comprehensive Study Guide to Thermodynamics');
assert(
  '5. cleanNotebookLMTitle strips "Comprehensive Study Guide to..."',
  title4 === 'Thermodynamics',
  `got "${title4}"`
);

// Test 3: deriveAcademicTitleFromContent extracts clean title from markdown headings
const mdContent = `
# Quantum Mechanics & Wave-Particle Duality

Summary: This document explores wave-particle duality, de Broglie wavelength, and Schrödinger's equation.

## Key Formulas
$E = h\\nu$
$\\lambda = \\frac{h}{p}$
`;
const derived1 = deriveAcademicTitleFromContent(mdContent, 'IMG_20261129_091522.jpg', 'image');
assert(
  '6. deriveAcademicTitleFromContent extracts clean topic title from # Heading',
  derived1 === 'Quantum Mechanics & Wave-Particle Duality',
  `got "${derived1}"`
);

// Test 4: deriveAcademicTitleFromContent extracts title from Topic: marker
const topicContent = `
**Topic:** Fluid Dynamics and Bernoulli's Principle
Overview: This study guide covers laminar flow, continuity equation, and Bernoulli's theorem.
`;
const derived2 = deriveAcademicTitleFromContent(topicContent, 'scan_002.pdf', 'pdf');
assert(
  '7. deriveAcademicTitleFromContent extracts clean topic title from **Topic:** marker',
  derived2 === 'Fluid Dynamics and Bernoulli\'s Principle',
  `got "${derived2}"`
);

// Test 5: getNotebookLMDisplayTitle replaces generic system filenames with content title
const fileWithGenericName = {
  id: 'f-1',
  name: 'IMG_20261129_091522.jpg',
  type: 'image',
  summary: 'A detailed study of Photosynthesis and the Calvin Cycle in chloroplasts.'
};
const displayTitle = getNotebookLMDisplayTitle(fileWithGenericName);
assert(
  '8. getNotebookLMDisplayTitle replaces generic camera name with content-derived topic',
  displayTitle.includes('Photosynthesis'),
  `got "${displayTitle}"`
);

console.log('\n==========================================================');
console.log(`SUMMARY: ${passCount} passed, ${failCount} failed.`);
console.log('==========================================================');

if (failCount > 0) process.exit(1);
