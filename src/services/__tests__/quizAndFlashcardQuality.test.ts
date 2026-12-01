import assert from 'node:assert';
import { spawn } from 'node:child_process';
import {
  cleanSourceAnnouncements,
  hasUnnecessarySourceAnnouncement,
  scoreInternetSourceAuthority,
  buildSourceUnderstanding,
  verifyAndRepairQuizQuestions,
  verifyAndRepairFlashcards,
  buildCleanGroundedQuizFallback
} from '../studyGenerationEngine';
import {
  detectAcademicSubject,
  extractOpeningSignature,
  gradeFillBlankAnswer,
  expandFillBlankAcceptedAnswers
} from '../quizDiversityEngine';

async function waitForServer(url: string, timeoutMs = 20000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status < 500) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for server at ${url}`);
}

function assertZeroSourceAnnouncements(text: string, internalNames: string[] = [], label = 'text'): void {
  assert.strictEqual(
    hasUnnecessarySourceAnnouncement(text),
    false,
    `${label} contains forbidden source announcement: "${text}"`
  );
  const lower = text.toLowerCase();
  for (const name of internalNames) {
    const cleanName = name.replace(/\.[^/.]+$/, '').toLowerCase().trim();
    if (cleanName.length >= 6) {
      assert.strictEqual(
        lower.includes(cleanName),
        false,
        `${label} leaked internal document filename "${name}": "${text}"`
      );
    }
  }
}

async function runUnitTests(): Promise<void> {
  console.log('--- 1. Unit Tests: Source Announcement Hygiene ---');

  const dirtySamples = [
    'According to your uploaded notes, light bends toward the normal when entering glass.',
    'Based on your Study Master Guide, Chapter 3, Ohm law relates current and voltage.',
    'From Chapter 3 of your PDF, mitochondria generate ATP via oxidative phosphorylation.',
    'In the provided article, enzymatic catalysis lowers activation energy.',
    'As discussed in the previous chapter, covalent bonds share electron pairs.',
    'As mentioned in your workspace resources, pressure is inversely proportional to volume.',
    'Your document explains that photosynthesis converts light energy into chemical energy.'
  ];

  for (const sample of dirtySamples) {
    assert.strictEqual(hasUnnecessarySourceAnnouncement(sample), true, `Expected detector to flag: ${sample}`);
    const cleaned = cleanSourceAnnouncements(sample, ['Study_Master_Guide_Ch3.pdf']);
    assert.strictEqual(hasUnnecessarySourceAnnouncement(cleaned), false, `Cleaned output still leaked source phrase: ${cleaned}`);
    assert(cleaned.length > 20, `Cleaned output should preserve educational substance: ${cleaned}`);
  }

  // Primary historical/legal documents MUST NOT be stripped awkwardly
  const constitutionSample = 'According to the U.S. Constitution, legislative power is vested in Congress.';
  assert.strictEqual(
    cleanSourceAnnouncements(constitutionSample),
    constitutionSample,
    'Must preserve genuine historical/legal primary document attribution'
  );
  const magnaCartaSample = 'Under the Magna Carta of 1215, even the monarch became subject to the law.';
  assert.strictEqual(
    hasUnnecessarySourceAnnouncement(magnaCartaSample),
    false,
    'Historical primary source Magna Carta must be allowed'
  );
  console.log('✅ Passed: Source announcement cleaning & historical primary source preservation.');

  console.log('--- 2. Unit Tests: Quiz Answer Verification, Distractors, Dedup & Randomization ---');
  const rawQuizInput = [
    {
      question: 'According to your uploaded notes, what is the SI unit of electrical resistance?',
      options: ['Ohm', 'Volt', 'Ampere', 'All of the above'],
      correctAnswer: 'Ohm',
      correctIndex: 0,
      explanation: 'From your document, the ohm is the SI unit of electrical resistance.',
      difficulty: 'Easy',
      type: 'MCQ',
      topic: 'Electricity'
    },
    {
      // Valid math MCQ with mis-indexed correctIndex repaired from correctAnswer
      question: 'Solve the quadratic equation $x^2 - 5x + 6 = 0$ for its real roots.',
      options: ['$x = 1, 6$', '$x = -2, -3$', '$x = 2, 3$', '$x = -1, 5$'],
      correctAnswer: '$x = 2, 3$',
      correctIndex: 0, // intentionally wrong index to verify auto-repair!
      explanation: 'Factoring yields $(x - 2)(x - 3) = 0$, so $x = 2$ or $x = 3$.',
      difficulty: 'Medium',
      type: 'MCQ',
      topic: 'Quadratics'
    },
    {
      // Near-duplicate of previous question -> must be filtered out!
      question: 'Solve the quadratic equation x^2 - 5x + 6 = 0 to find its real roots.',
      options: ['$x = 1, 6$', '$x = -2, -3$', '$x = 2, 3$', '$x = -1, 5$'],
      correctAnswer: '$x = 2, 3$',
      correctIndex: 2,
      explanation: 'Factoring yields $(x - 2)(x - 3) = 0$.',
      difficulty: 'Medium',
      type: 'MCQ',
      topic: 'Quadratics'
    },
    {
      question: 'According to Chapter 2, what happens to the angle of refraction when light enters water from air?',
      options: [
        'It bends toward the normal line',
        'It bends away from the normal line',
        'It continues straight without bending',
        'It immediately converts to X-rays'
      ],
      correctAnswer: 'It bends toward the normal line',
      correctIndex: 0,
      explanation: 'Because water has a higher refractive index than air, the wave slows down and bends toward the normal.',
      difficulty: 'Medium',
      type: 'MCQ',
      topic: 'Optics'
    },
    {
      question: 'What is the ideal gas law equation relating pressure, volume, moles, and temperature?',
      options: ['$PV = nRT$', '$P + V = nRT$', '$PV = n / RT$', '$P = VnRT$'],
      correctAnswer: '$PV = nRT$',
      correctIndex: 0,
      explanation: 'The ideal gas law states $PV = nRT$.',
      difficulty: 'Medium',
      type: 'MCQ',
      topic: 'Thermodynamics'
    }
  ];

  const verifiedQuiz = verifyAndRepairQuizQuestions({
    rawQuestions: rawQuizInput,
    questionType: 'MCQ',
    difficulty: 'Medium',
    defaultTopic: 'Physics & Math',
    internalSourceNames: ['Physics_Study_Guide.pdf'],
    maxCount: 10
  });

  // Question 1 has "All of the above" (rejected); Q3 is duplicate of Q2 (rejected) -> Q2, Q4, Q5 survive!
  assert.strictEqual(verifiedQuiz.verifiedQuestions.length, 3, `Expected 3 surviving valid MCQs, got ${verifiedQuiz.verifiedQuestions.length}`);
  const qQuad = verifiedQuiz.verifiedQuestions.find((q) => q.question.includes('x^2 - 5x + 6'));
  assert(qQuad, 'Quadratic equation question should survive');
  assert.strictEqual(
    qQuad!.options[qQuad!.correctIndex],
    '$x = 2, 3$',
    `Expected repaired & randomized correctIndex to point to "$x = 2, 3$", got "${qQuad!.options[qQuad!.correctIndex]}"`
  );
  for (const q of verifiedQuiz.verifiedQuestions) {
    assertZeroSourceAnnouncements(q.question, ['Physics_Study_Guide.pdf'], 'verifiedQuiz.question');
    assertZeroSourceAnnouncements(q.explanation, ['Physics_Study_Guide.pdf'], 'verifiedQuiz.explanation');
    assert.strictEqual(q.options.length, 4, 'MCQ must have 4 options');
    assert.strictEqual(new Set(q.options.map((o) => o.toLowerCase())).size, 4, 'All 4 MCQ options must be unique');
  }

  // Test True/False explanation contradiction filter
  const tfCheck = verifyAndRepairQuizQuestions({
    rawQuestions: [
      {
        question: 'Photosynthesis releases carbon dioxide as its primary waste product.',
        options: ['True', 'False'],
        correctIndex: 0, // Wrong!
        correctAnswer: 'True',
        explanation: 'False — Photosynthesis consumes carbon dioxide and releases oxygen.',
        difficulty: 'Easy',
        type: 'TF',
        topic: 'Biology'
      },
      {
        question: 'Snell law defines refraction using refractive indices of two media.',
        options: ['True', 'False'],
        correctIndex: 0,
        correctAnswer: 'True',
        explanation: 'True — $n_1 \\sin\\theta_1 = n_2 \\sin\\theta_2$ governs refraction across boundaries.',
        difficulty: 'Easy',
        type: 'TF',
        topic: 'Optics'
      }
    ],
    questionType: 'TF',
    difficulty: 'Easy',
    defaultTopic: 'Science',
    maxCount: 5
  });
  // Verify either fixed or rejected (never leaves True with "False — ..." explanation intact if contradicted)
  for (const q of tfCheck.verifiedQuestions) {
    if (q.explanation.startsWith('False')) {
      assert.strictEqual(q.correctIndex, 1, 'T/F contradiction must flip or reject invalid correctIndex');
    }
  }
  console.log('✅ Passed: Quiz verification, distractor filtering, dedup & index repair.');

  console.log('--- 3. Unit Tests: Flashcards Verification & Insufficient/Empty Source Guard ---');
  const fcCheck = verifyAndRepairFlashcards({
    rawCards: [
      {
        front: 'According to your notes, what is the formula for kinetic energy?',
        back: 'From Chapter 2 of your guide, kinetic energy equals $KE = \\frac{1}{2}mv^2$ (measured in Joules).',
        topic: 'Mechanics',
        difficulty: 'Medium'
      },
      {
        front: 'What is the formula for kinetic energy?',
        back: 'Kinetic energy equals $KE = \\frac{1}{2}mv^2$ in Joules.',
        topic: 'Mechanics',
        difficulty: 'Medium'
      },
      {
        front: 'What is reflection? What is refraction? What is diffraction?',
        back: 'Multiple unrelated concepts jammed together.',
        topic: 'Optics',
        difficulty: 'Medium'
      }
    ],
    difficulty: 'Medium',
    defaultTopic: 'Physics',
    internalSourceNames: ['Chapter2_Notes.pdf'],
    maxCount: 10
  });
  assert.strictEqual(fcCheck.verifiedCards.length, 1, 'Expected dedup + multi-question rejection to leave 1 crisp card');
  assertZeroSourceAnnouncements(fcCheck.verifiedCards[0].front, ['Chapter2_Notes.pdf'], 'fc.front');
  assertZeroSourceAnnouncements(fcCheck.verifiedCards[0].back, ['Chapter2_Notes.pdf'], 'fc.back');
  assert(fcCheck.verifiedCards[0].back.includes('$KE ='), 'LaTeX formula must be preserved cleanly');

  // Authority ranking test
  const eduScore = scoreInternetSourceAuthority({ domain: 'ocw.mit.edu', url: 'https://ocw.mit.edu/physics', name: 'MIT OCW Physics' });
  const wikiScore = scoreInternetSourceAuthority({ domain: 'en.wikipedia.org', url: 'https://en.wikipedia.org/wiki/Refraction', name: 'Refraction' });
  const blogScore = scoreInternetSourceAuthority({ domain: 'randomstudyblog.blogspot.com', url: 'https://randomstudyblog.blogspot.com/post', name: 'My Blog' });
  assert(eduScore > wikiScore && wikiScore > blogScore, `Expected MIT (.edu) > Wikipedia > random blog (${eduScore} > ${wikiScore} > ${blogScore})`);

  // Insufficient content test (3 short facts, request 30)
  const microDocUnderstanding = buildSourceUnderstanding({
    mode: 'uploaded',
    files: [
      {
        id: 'micro-1',
        name: 'Short_Bio_Note.txt',
        transcription:
          'Photosynthesis is the process by which plants convert light energy into chemical energy. Chlorophyll is the green pigment that absorbs red and blue wavelengths in chloroplasts. Cellular Respiration breaks down glucose to synthesize ATP in mitochondria.'
      }
    ],
    requestedCount: 30
  });
  assert.strictEqual(microDocUnderstanding.sufficiency, 'limited', '3-fact note requesting 30 items must be flagged limited');
  assert(microDocUnderstanding.maxSupportableItems <= 5, `Max supportable items must be <= 5, got ${microDocUnderstanding.maxSupportableItems}`);
  const microFallback = buildCleanGroundedQuizFallback({
    understanding: microDocUnderstanding,
    questionCount: microDocUnderstanding.maxSupportableItems,
    difficulty: 'Medium',
    questionType: 'MCQ'
  });
  assert(microFallback.questions.length > 0 && microFallback.questions.length <= 5, `Must return 1..5 grounded questions without padding to 30, got ${microFallback.questions.length}`);

  // Blank/corrupt file test
  const emptyUnderstanding = buildSourceUnderstanding({
    mode: 'uploaded',
    files: [
      {
        id: 'blank-pdf',
        name: 'Blank_Scan.pdf',
        type: 'pdf',
        summary: '',
        transcription: ''
      }
    ],
    requestedCount: 10
  });
  assert.strictEqual(emptyUnderstanding.sufficiency, 'empty', 'Blank file with no text and no media payload must be flagged empty');
  console.log('✅ Passed: Flashcard verification, authority ranking, limited-doc guard & empty-file check.');
}

async function runLiveServerTests(): Promise<void> {
  console.log('\n--- 4. Live Server Acceptance Tests (Tests 1-7 against dist/server.cjs) ---');
  const port = 3457;
  const serverProc = spawn(process.execPath, ['dist/server.cjs'], {
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  serverProc.stderr?.on('data', (d) => {
    const msg = d.toString().trim();
    if (msg) console.error('[Server Err]:', msg);
  });

  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await waitForServer(`${baseUrl}/api/health`, 20000);

    // TEST 1: Quiz Generation — Internet Resources ("reflection and refraction", 10 Medium MCQs)
    const test1Res = await fetch(`${baseUrl}/api/generate-quiz-questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'internet',
        internetTopic: 'Physics reflection and refraction',
        count: 10,
        difficulty: 'Medium',
        questionType: 'MCQ'
      })
    });
    const test1Data: any = await test1Res.json();
    assert.strictEqual(test1Res.ok, true, `TEST 1 failed (${test1Res.status}): ${JSON.stringify(test1Data)}`);
    assert(Array.isArray(test1Data.questions) && test1Data.questions.length >= 4, `TEST 1 expected multiple verified questions, got ${test1Data.questions?.length}`);
    const test1Positions = new Set<number>();
    const test1Prompts = new Set<string>();
    for (const q of test1Data.questions) {
      assertZeroSourceAnnouncements(q.question, [], 'TEST 1 question');
      assertZeroSourceAnnouncements(q.explanation, [], 'TEST 1 explanation');
      assert.strictEqual(q.options.length, 4, 'TEST 1 MCQ must have 4 options');
      assert.strictEqual(new Set(q.options.map((o: string) => o.toLowerCase())).size, 4, 'TEST 1 MCQ options must be unique');
      assert(q.correctIndex >= 0 && q.correctIndex <= 3, 'TEST 1 valid correctIndex 0..3');
      test1Positions.add(q.correctIndex);
      const normP = q.question.toLowerCase();
      assert(!test1Prompts.has(normP), 'TEST 1 duplicate question found');
      test1Prompts.add(normP);
    }
    assert(test1Positions.size >= 2, `TEST 1 expected balanced correct option positions across indices, got ${Array.from(test1Positions)}`);
    console.log(`✅ TEST 1 (Internet Quiz - Optics): ${test1Data.questions.length} verified questions, positions=${JSON.stringify(Array.from(test1Positions))}`);

    // TEST 2: Quiz Generation — Workspace Resources (ZERO "According to your notes / Study Master Guide / Chapter 3")
    const physicsDocName = 'Physics_Study_Master_Guide_Ch3.pdf';
    const test2Res = await fetch(`${baseUrl}/api/generate-quiz-questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'uploaded',
        files: [
          {
            id: 'ws-phys-1',
            name: physicsDocName,
            type: 'pdf',
            transcription: [
              'Law of Reflection states that the angle of incidence equals the angle of reflection measured relative to the normal.',
              'Refraction is the bending of light when it passes obliquely from one transparent medium to another with a different optical density.',
              'Snell Law describes refraction quantitatively using n1 * sin(theta1) = n2 * sin(theta2).',
              'Total Internal Reflection occurs when light travels from a denser medium to a rarer medium at an angle exceeding the critical angle.',
              'Diffraction refers to the bending and spreading of waves around obstacles or through narrow apertures comparable in size to their wavelength.',
              'Kinetic Energy is the energy possessed by a moving body, expressed mathematically as $KE = \\frac{1}{2}mv^2$.'
            ].join(' ')
          }
        ],
        count: 6,
        difficulty: 'Medium',
        questionType: 'MCQ'
      })
    });
    const test2Data: any = await test2Res.json();
    assert.strictEqual(test2Res.ok, true, `TEST 2 failed: ${JSON.stringify(test2Data)}`);
    assert(Array.isArray(test2Data.questions) && test2Data.questions.length >= 4, `TEST 2 expected >=4 workspace questions, got ${test2Data.questions?.length}`);
    for (const q of test2Data.questions) {
      assertZeroSourceAnnouncements(q.question, [physicsDocName], 'TEST 2 question');
      assertZeroSourceAnnouncements(q.explanation, [physicsDocName], 'TEST 2 explanation');
      assert.strictEqual(q.options.length, 4, 'TEST 2 options must be 4');
      assert.strictEqual(new Set(q.options.map((o: string) => o.toLowerCase())).size, 4, 'TEST 2 options unique');
    }
    console.log(`✅ TEST 2 (Workspace Quiz - Zero Source Narration): ${test2Data.questions.length} clean verified questions`);

    // TEST 3: Flashcard Generation — Internet Resources (Human Biology)
    const test3Res = await fetch(`${baseUrl}/api/generate-flashcards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'internet',
        internetTopic: 'Cellular respiration',
        count: 6,
        difficulty: 'Medium'
      })
    });
    const test3Data: any = await test3Res.json();
    assert.strictEqual(test3Res.ok, true, `TEST 3 failed: ${JSON.stringify(test3Data)}`);
    assert(Array.isArray(test3Data.flashcards) && test3Data.flashcards.length >= 4, `TEST 3 expected >=4 biology cards, got ${test3Data.flashcards?.length}`);
    assertZeroSourceAnnouncements(test3Data.coverageSummary || '', [], 'TEST 3 coverageSummary');
    for (const fc of test3Data.flashcards) {
      assertZeroSourceAnnouncements(fc.front, [], 'TEST 3 fc.front');
      assertZeroSourceAnnouncements(fc.back, [], 'TEST 3 fc.back');
      assert(!fc.front.toLowerCase().includes('active recall'), 'Must never return dummy active recall');
    }
    console.log(`✅ TEST 3 (Internet Flashcards - Cellular Respiration): ${test3Data.flashcards.length} verified active-recall cards`);

    // TEST 4: Flashcard Generation — Workspace Resources (Chemistry with LaTeX Formulas)
    const chemDocName = 'Chemistry_Thermodynamics_Chapter4.pdf';
    const test4Res = await fetch(`${baseUrl}/api/generate-flashcards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'uploaded',
        files: [
          {
            id: 'ws-chem-1',
            name: chemDocName,
            type: 'pdf',
            formulas: ['PV = nRT', 'pH = -\\log_{10}[H^+]'],
            transcription: [
              'Ideal Gas Law relates pressure, volume, moles, and temperature via $PV = nRT$.',
              'Boyle Law states that at constant temperature, gas pressure is inversely proportional to volume.',
              'Le Chatelier Principle predicts that a system at equilibrium shifts to counteract an imposed change in concentration, temperature, or pressure.',
              'Enthalpy Change is defined as heat absorbed or released under constant pressure during a chemical reaction.',
              'Catalyst accelerates a chemical reaction by providing an alternative pathway with lower activation energy without being consumed.'
            ].join(' ')
          }
        ],
        count: 6,
        difficulty: 'Medium'
      })
    });
    const test4Data: any = await test4Res.json();
    assert.strictEqual(test4Res.ok, true, `TEST 4 failed: ${JSON.stringify(test4Data)}`);
    assert(Array.isArray(test4Data.flashcards) && test4Data.flashcards.length >= 4, `TEST 4 expected >=4 chem cards, got ${test4Data.flashcards?.length}`);
    const hasLatexCard = test4Data.flashcards.some((c: any) => String(c.front + c.back).includes('$'));
    assert.strictEqual(hasLatexCard, true, 'TEST 4 expected LaTeX formula preservation in flashcards');
    for (const fc of test4Data.flashcards) {
      assertZeroSourceAnnouncements(fc.front, [chemDocName], 'TEST 4 fc.front');
      assertZeroSourceAnnouncements(fc.back, [chemDocName], 'TEST 4 fc.back');
    }
    console.log(`✅ TEST 4 (Workspace Flashcards - Chemistry + LaTeX): ${test4Data.flashcards.length} clean cards`);

    // TEST 5: Mathematical Quiz Accuracy (Quadratic Equations)
    const test5Res = await fetch(`${baseUrl}/api/generate-quiz-questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'internet',
        internetTopic: 'Quadratic equation',
        count: 10,
        difficulty: 'Hard',
        questionType: 'MCQ'
      })
    });
    const test5Data: any = await test5Res.json();
    assert.strictEqual(test5Res.ok, true, `TEST 5 failed: ${JSON.stringify(test5Data)}`);
    assert(Array.isArray(test5Data.questions) && test5Data.questions.length >= 4, `TEST 5 expected multiple verified math questions, got ${test5Data.questions?.length}`);
    for (const q of test5Data.questions) {
      assertZeroSourceAnnouncements(q.question, [], 'TEST 5 question');
      assert.strictEqual(q.options.length, 4, 'TEST 5 MCQ must have 4 options');
      if (q.correctAnswer) {
        assert.strictEqual(
          q.options[q.correctIndex],
          q.correctAnswer,
          `TEST 5 correctAnswer mismatch: options[${q.correctIndex}]="${q.options[q.correctIndex]}" vs "${q.correctAnswer}"`
        );
      }
    }
    console.log(`✅ TEST 5 (Mathematical Quiz - Quadratic Equations): ${test5Data.questions.length} verified questions`);

    // TEST 6A: Insufficient Content -> Request 30 MCQs from 3-fact note -> Must NOT invent 27 filler questions!
    const test6aRes = await fetch(`${baseUrl}/api/generate-quiz-questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'uploaded',
        files: [
          {
            id: 'tiny-doc',
            name: 'Three_Facts_Only.txt',
            transcription:
              'Photosynthesis is the conversion of light energy into chemical energy by autotrophs. Chlorophyll is the light-absorbing pigment inside chloroplast thylakoids. RuBisCO catalyzes carbon fixation during the Calvin cycle.'
          }
        ],
        count: 30,
        difficulty: 'Medium',
        questionType: 'MCQ'
      })
    });
    const test6aData: any = await test6aRes.json();
    assert.strictEqual(test6aRes.ok, true, `TEST 6A expected clean limited 200 response, got ${test6aRes.status}`);
    assert(test6aData.questions.length <= 5, `TEST 6A must NOT pad 3 facts to 30 questions! Got ${test6aData.questions.length}`);
    assert(Boolean(test6aData.limitationNotice), 'TEST 6A must return honest limitationNotice explaining insufficient content');
    console.log(`✅ TEST 6A (Insufficient Content Guard - Quiz): returned ${test6aData.questions.length} grounded questions + limitationNotice`);

    // TEST 6B: Blank/Corrupted PDF -> Must return HTTP 422 NO_EXTRACTABLE_CONTENT!
    const test6bRes = await fetch(`${baseUrl}/api/generate-quiz-questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'uploaded',
        files: [
          {
            id: 'corrupt-pdf',
            name: 'Empty_Scan.pdf',
            type: 'pdf',
            summary: '',
            transcription: ''
          }
        ],
        count: 10,
        difficulty: 'Medium',
        questionType: 'MCQ'
      })
    });
    const test6bData: any = await test6bRes.json();
    assert.strictEqual(test6bRes.status, 422, `TEST 6B blank PDF must return 422, got ${test6bRes.status}`);
    assert.strictEqual(test6bData.code, 'NO_EXTRACTABLE_CONTENT', 'TEST 6B must return NO_EXTRACTABLE_CONTENT code');
    assert(Boolean(test6bData.error), 'TEST 6B must include user-friendly error message');
    console.log(`✅ TEST 6B (Blank PDF Guard - Quiz): HTTP ${test6bRes.status} (${test6bData.code})`);

    // TEST 6C: Blank PDF -> Flashcards must also return 422 NO_EXTRACTABLE_CONTENT!
    const test6cRes = await fetch(`${baseUrl}/api/generate-flashcards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'uploaded',
        files: [{ id: 'empty-1', name: 'Empty_Scan.pdf', type: 'pdf', summary: '', transcription: '' }],
        count: 6,
        difficulty: 'Medium'
      })
    });
    assert.strictEqual(test6cRes.status, 422, `TEST 6C blank PDF flashcards must return 422, got ${test6cRes.status}`);
    console.log(`✅ TEST 6C (Blank PDF Guard - Flashcards): HTTP ${test6cRes.status}`);

    // TEST 7: Analyze endpoint filename hygiene
    const test7Res = await fetch(`${baseUrl}/api/analyze-quiz-materials`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files: [
          {
            id: 'ws-a',
            name: 'Lecture_09_Quantum_Mechanics_Final_v2.pdf',
            transcription: 'Wavefunction describes the quantum state of an isolated quantum system. Heisenberg Uncertainty Principle establishes a fundamental limit on simultaneously knowing position and momentum.'
          }
        ]
      })
    });
    const test7Data: any = await test7Res.json();
    assert.strictEqual(test7Res.ok, true, `TEST 7 analyze failed: ${test7Res.status}`);
    assertZeroSourceAnnouncements(test7Data.summary || '', ['Lecture_09_Quantum_Mechanics_Final_v2.pdf'], 'TEST 7 summary');
    console.log('✅ TEST 7 (Material Analysis Hygiene): Clean subject-focused summary without filename narration');

    console.log('\n--- 5. Section 17 Mandatory Testing Requirements (Tests A through G) ---');

    // =========================================================================
    // TEST A — Multiple Choice Questions (20 medium-level Physics questions)
    // =========================================================================
    const testARes = await fetch(`${baseUrl}/api/generate-quiz-questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'internet',
        internetTopic: 'Physics mechanics, electromagnetism, optics, and energy',
        count: 20,
        difficulty: 'Medium',
        questionType: 'MCQ'
      })
    });
    const testAData: any = await testARes.json();
    assert.strictEqual(testARes.ok, true, `TEST A failed (${testARes.status}): ${JSON.stringify(testAData)}`);
    assert.strictEqual(testAData.questions?.length, 20, `TEST A expected 20 Physics MCQs, got ${testAData.questions?.length}`);

    const testAOpenings = new Map<string, number>();
    const testAStyles = new Set<string>();
    const testAOptionPositions = new Set<number>();
    let whichOfTheFollowingCount = 0;

    for (const q of testAData.questions) {
      assertZeroSourceAnnouncements(q.question, [], 'TEST A question');
      assertZeroSourceAnnouncements(q.explanation, [], 'TEST A explanation');
      assert.strictEqual(q.options.length, 4, 'TEST A MCQ must have 4 options');
      assert.strictEqual(new Set(q.options.map((o: string) => o.toLowerCase())).size, 4, 'TEST A 4 unique options');
      assert(q.correctIndex >= 0 && q.correctIndex <= 3, 'TEST A valid correctIndex');
      assert.strictEqual(q.options[q.correctIndex], q.correctAnswer, 'TEST A correctAnswer must match options[correctIndex]');
      assert(
        !/Which concept corresponds to the following principle/i.test(q.question),
        `TEST A must not use repetitive template: "${q.question}"`
      );
      if (/^Which of the following\b/i.test(q.question.trim())) {
        whichOfTheFollowingCount++;
      }
      const sig = extractOpeningSignature(q.question);
      testAOpenings.set(sig, (testAOpenings.get(sig) || 0) + 1);
      if (q.questionType || q.questionStyle) testAStyles.add(q.questionType || q.questionStyle);
      testAOptionPositions.add(q.correctIndex);
    }
    assert(whichOfTheFollowingCount <= 2, `TEST A found too many "Which of the following" stems: ${whichOfTheFollowingCount}`);
    assert(testAOpenings.size >= 8, `TEST A expected >=8 distinct 3-word opening signatures across 20 questions, got ${testAOpenings.size}`);
    assert(testAOptionPositions.size >= 3, `TEST A expected randomized answer positions across indices, got ${Array.from(testAOptionPositions)}`);
    console.log(
      `✅ TEST A (20 Medium Physics MCQs): 20 questions, ${testAOpenings.size} distinct openings, ${testAStyles.size} cognitive styles, positions=${JSON.stringify(Array.from(testAOptionPositions))}`
    );

    // =========================================================================
    // TEST B — Fill in the Blanks (15 Biology questions)
    // =========================================================================
    const testBRes = await fetch(`${baseUrl}/api/generate-quiz-questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'internet',
        internetTopic: 'Biology cellular respiration, photosynthesis, genetics, and cell biology',
        count: 15,
        difficulty: 'Medium',
        questionType: 'FillBlank'
      })
    });
    const testBData: any = await testBRes.json();
    assert.strictEqual(testBRes.ok, true, `TEST B failed (${testBRes.status}): ${JSON.stringify(testBData)}`);
    assert.strictEqual(testBData.questions?.length, 15, `TEST B expected 15 Biology Fill-in-the-Blank questions, got ${testBData.questions?.length}`);

    const forbiddenStopwords = new Set(['is', 'are', 'was', 'were', 'the', 'a', 'an', 'and', 'or', 'of', 'in', 'to', 'for']);
    const testBOpenings = new Set<string>();
    for (const q of testBData.questions) {
      assertZeroSourceAnnouncements(q.question, [], 'TEST B question');
      assert(q.question.includes('_______'), `TEST B FillBlank question must include blank placeholder: "${q.question}"`);
      assert(!/^Complete the statement:/i.test(q.question.trim()), `TEST B must not use repetitive "Complete the statement:" prefix: "${q.question}"`);
      const ans = String(q.correctAnswer || '').trim();
      assert(ans.length >= 2, `TEST B correctAnswer must be meaningful, got "${ans}"`);
      assert(!forbiddenStopwords.has(ans.toLowerCase()), `TEST B blanked a trivial stopword: "${ans}"`);
      assert(Array.isArray(q.acceptedAnswers) && q.acceptedAnswers.length >= 1, 'TEST B must provide acceptedAnswers array');
      assert.strictEqual(gradeFillBlankAnswer(ans.toLowerCase(), ans, q.acceptedAnswers), true, 'TEST B case-insensitive grading failed');
      testBOpenings.add(extractOpeningSignature(q.question));
    }
    // Verify singular/plural and unit equivalency in gradeFillBlankAnswer
    assert.strictEqual(
      gradeFillBlankAnswer('mitochondria', 'Mitochondrion', expandFillBlankAcceptedAnswers('Mitochondrion')),
      true,
      'TEST B must accept Mitochondria for Mitochondrion'
    );
    assert.strictEqual(
      gradeFillBlankAnswer('N', 'Newton', expandFillBlankAcceptedAnswers('Newton')),
      true,
      'TEST B must accept N for Newton'
    );
    assert(testBOpenings.size >= 6, `TEST B expected diverse sentence structures across 15 FillBlanks, got ${testBOpenings.size}`);
    console.log(`✅ TEST B (15 Biology Fill-in-the-Blanks): 15 questions, ${testBOpenings.size} distinct openings, rich acceptedAnswers & equivalency grading`);

    // =========================================================================
    // TEST C — Match the Following (5 matching exercises)
    // =========================================================================
    const testCRes = await fetch(`${baseUrl}/api/generate-quiz-questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'internet',
        internetTopic: 'Physics laws, cell biology structures, and scientific principles',
        count: 5,
        difficulty: 'Medium',
        questionType: 'MatchFollowing'
      })
    });
    const testCData: any = await testCRes.json();
    assert.strictEqual(testCRes.ok, true, `TEST C failed (${testCRes.status}): ${JSON.stringify(testCData)}`);
    assert.strictEqual(testCData.questions?.length, 5, `TEST C expected 5 Match the Following exercises, got ${testCData.questions?.length}`);

    const testCPairSignatures = new Set<string>();
    for (const q of testCData.questions) {
      assertZeroSourceAnnouncements(q.question, [], 'TEST C question');
      assert(Array.isArray(q.pairs) && q.pairs.length >= 4 && q.pairs.length <= 6, `TEST C expected 4..6 pairs, got ${q.pairs?.length}`);
      assert(Array.isArray(q.columnA) && q.columnA.length === q.pairs.length, 'TEST C must include columnA');
      assert(Array.isArray(q.columnB) && q.columnB.length === q.pairs.length, 'TEST C must include columnB');
      assert(Array.isArray(q.correctPairs) && q.correctPairs.length === q.pairs.length, 'TEST C must include correctPairs array');

      // Check 1-to-1 unambiguous uniqueness
      const leftSet = new Set(q.pairs.map((p: any) => String(p.left).toLowerCase()));
      const rightSet = new Set(q.pairs.map((p: any) => String(p.right).toLowerCase()));
      assert.strictEqual(leftSet.size, q.pairs.length, 'TEST C Column A items must be unique');
      assert.strictEqual(rightSet.size, q.pairs.length, 'TEST C Column B items must be unique');

      // Verify Column B is genuinely deranged (no item sits at the same index as its Column A partner)
      let sameIndexMatches = 0;
      for (let i = 0; i < q.pairs.length; i++) {
        const colBText = typeof q.columnB[i] === 'string' ? q.columnB[i] : q.columnB[i]?.text;
        if (colBText === q.pairs[i].right) {
          sameIndexMatches++;
        }
        const cp = q.correctPairs[i];
        const matchedA = q.columnA.find((a: any) => a.id === cp.columnAId);
        const matchedB = q.columnB.find((b: any) => b.id === cp.columnBId);
        assert(matchedA && matchedB, 'TEST C correctPairs IDs must resolve in columnA and columnB');
        assert.strictEqual(matchedA.text, q.pairs[i].left, 'TEST C columnA text must match pair.left');
        assert.strictEqual(matchedB.text, q.pairs[i].right, 'TEST C correctPairs must map columnAId -> columnBId accurately');
      }
      assert.strictEqual(sameIndexMatches, 0, 'TEST C Column B must be fully deranged from Column A order');
      testCPairSignatures.add(Array.from(leftSet).sort().join('|'));
    }
    assert(testCPairSignatures.size >= 4, `TEST C expected distinct matching sets across 5 exercises, got ${testCPairSignatures.size}`);
    console.log(`✅ TEST C (5 Match the Following Exercises): 5 exercises, 4-5 pairs each, fully deranged Column B, verified 1-to-1 mappings`);

    // =========================================================================
    // TEST D — True or False (20 Chemistry questions)
    // =========================================================================
    const testDRes = await fetch(`${baseUrl}/api/generate-quiz-questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'internet',
        internetTopic: 'Chemistry gas laws, chemical equilibrium, acids and bases, thermodynamics, and bonding',
        count: 20,
        difficulty: 'Medium',
        questionType: 'TF'
      })
    });
    const testDData: any = await testDRes.json();
    assert.strictEqual(testDRes.ok, true, `TEST D failed (${testDRes.status}): ${JSON.stringify(testDData)}`);
    assert.strictEqual(testDData.questions?.length, 20, `TEST D expected 20 Chemistry True/False questions, got ${testDData.questions?.length}`);

    let trueCount = 0;
    let falseCount = 0;
    let alternatingTransitions = 0;
    const tfSequence: string[] = [];

    for (let i = 0; i < testDData.questions.length; i++) {
      const q = testDData.questions[i];
      assertZeroSourceAnnouncements(q.question, [], 'TEST D question');
      assertZeroSourceAnnouncements(q.explanation, [], 'TEST D explanation');
      assert.deepStrictEqual(q.options, ['True', 'False'], 'TEST D options must be ["True", "False"]');
      assert(!/^True or False:/i.test(q.question.trim()), `TEST D statement must be a clean declarative statement without "True or False:" prefix: "${q.question}"`);
      const ans = q.options[q.correctIndex];
      if (ans === 'True') trueCount++;
      else falseCount++;
      tfSequence.push(ans === 'True' ? 'T' : 'F');
      if (i > 0 && tfSequence[i] !== tfSequence[i - 1]) {
        alternatingTransitions++;
      }
      if (ans === 'False') {
        assert(q.explanation.length >= 20, 'TEST D False statement must have an error-correcting explanation');
      }
    }
    assert(trueCount >= 7 && trueCount <= 13, `TEST D expected balanced True count (7..13 of 20), got True=${trueCount}, False=${falseCount}`);
    assert(alternatingTransitions < 18, `TEST D must NOT strictly alternate T,F,T,F across all 20 items: ${tfSequence.join('')}`);
    console.log(`✅ TEST D (20 Chemistry True/False): True=${trueCount}, False=${falseCount}, pattern=${tfSequence.join('')} (non-alternating, balanced)`);

    // =========================================================================
    // TEST E — Workspace Resource Test (All 4 question types from uploaded doc)
    // =========================================================================
    const workspaceDoc = {
      id: 'ws-comprehensive-1',
      name: 'Cell_Biology_and_Energetics_Notes.pdf',
      type: 'pdf',
      transcription: [
        'Photosynthesis is the biochemical pathway in chloroplasts that converts light energy, carbon dioxide, and water into glucose and oxygen.',
        'Chlorophyll is the primary photosynthetic pigment inside thylakoid membranes that absorbs red and blue light wavelengths.',
        'Cellular Respiration is the metabolic process in mitochondria that oxidizes glucose to generate ATP, carbon dioxide, and water.',
        'Glycolysis is the cytoplasmic pathway that splits one six-carbon glucose molecule into two three-carbon pyruvate molecules with a net gain of 2 ATP.',
        'Mitosis is the process of eukaryotic nuclear division that produces two genetically identical diploid daughter cells.',
        'Osmosis is the passive diffusion of water molecules across a selectively permeable membrane from higher water potential to lower water potential.'
      ].join(' ')
    };

    for (const qType of ['MCQ', 'FillBlank', 'MatchFollowing', 'TF'] as const) {
      const reqCount = qType === 'MatchFollowing' ? 2 : 5;
      const wsRes = await fetch(`${baseUrl}/api/generate-quiz-questions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceType: 'uploaded',
          files: [workspaceDoc],
          count: reqCount,
          difficulty: 'Medium',
          questionType: qType
        })
      });
      const wsData: any = await wsRes.json();
      assert.strictEqual(wsRes.ok, true, `TEST E (${qType}) failed: ${JSON.stringify(wsData)}`);
      assert(Array.isArray(wsData.questions) && wsData.questions.length >= 1, `TEST E (${qType}) returned no questions`);
      for (const q of wsData.questions) {
        assertZeroSourceAnnouncements(q.question, [workspaceDoc.name], `TEST E (${qType}) question`);
        assertZeroSourceAnnouncements(q.explanation || '', [workspaceDoc.name], `TEST E (${qType}) explanation`);
      }
    }
    console.log('✅ TEST E (Workspace Resource - All 4 Question Types): MCQ, FillBlank, MatchFollowing, TF grounded with zero source announcements');

    // =========================================================================
    // TEST F — Internet Source Test (All 4 question types from internet research)
    // =========================================================================
    for (const qType of ['MCQ', 'FillBlank', 'MatchFollowing', 'TF'] as const) {
      const reqCount = qType === 'MatchFollowing' ? 3 : 6;
      const netRes = await fetch(`${baseUrl}/api/generate-quiz-questions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceType: 'internet',
          internetTopic: 'Computer Science data structures and algorithms',
          count: reqCount,
          difficulty: 'Medium',
          questionType: qType
        })
      });
      const netData: any = await netRes.json();
      assert.strictEqual(netRes.ok, true, `TEST F (${qType}) failed: ${JSON.stringify(netData)}`);
      assert.strictEqual(netData.questions?.length, reqCount, `TEST F (${qType}) expected ${reqCount} questions, got ${netData.questions?.length}`);
      for (const q of netData.questions) {
        assertZeroSourceAnnouncements(q.question, [], `TEST F (${qType}) question`);
        assertZeroSourceAnnouncements(q.explanation || '', [], `TEST F (${qType}) explanation`);
      }
    }
    console.log('✅ TEST F (Internet Source - All 4 Question Types): MCQ, FillBlank, MatchFollowing, TF accurate & diverse');

    // =========================================================================
    // TEST G — Cross-Subject Test (7 Academic Subjects)
    // =========================================================================
    const crossSubjects = [
      { label: 'Mathematics', topic: 'Mathematics quadratic equations, calculus derivatives, and Pythagoras theorem', expectedDomain: 'mathematics', allowNumerical: true },
      { label: 'Physics', topic: 'Physics Newton laws, Ohm law, and refraction of light', expectedDomain: 'physics', allowNumerical: true },
      { label: 'Chemistry', topic: 'Chemistry ideal gas law, pH scale, and chemical equilibrium', expectedDomain: 'chemistry', allowNumerical: true },
      { label: 'Biology', topic: 'Biology photosynthesis, cellular respiration, and DNA replication', expectedDomain: 'biology', allowNumerical: false },
      { label: 'History', topic: 'World History Magna Carta, French Revolution, and Industrial Revolution', expectedDomain: 'history', allowNumerical: false },
      { label: 'Geography', topic: 'Geography plate tectonics, Coriolis effect, and rain shadow effect', expectedDomain: 'geography', allowNumerical: false },
      { label: 'Computer Science', topic: 'Computer Science binary search, hash tables, and recursion', expectedDomain: 'computer_science', allowNumerical: false }
    ];

    for (const subj of crossSubjects) {
      const detected = detectAcademicSubject(subj.topic);
      assert.strictEqual(detected.domain, subj.expectedDomain, `TEST G expected domain "${subj.expectedDomain}" for "${subj.topic}", got "${detected.domain}"`);

      const subjRes = await fetch(`${baseUrl}/api/generate-quiz-questions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceType: 'internet',
          internetTopic: subj.topic,
          count: 6,
          difficulty: 'Medium',
          questionType: 'MCQ'
        })
      });
      const subjData: any = await subjRes.json();
      assert.strictEqual(subjRes.ok, true, `TEST G (${subj.label}) failed: ${JSON.stringify(subjData)}`);
      assert.strictEqual(subjData.questions?.length, 6, `TEST G (${subj.label}) expected 6 questions, got ${subjData.questions?.length}`);

      for (const q of subjData.questions) {
        assertZeroSourceAnnouncements(q.question, [], `TEST G (${subj.label}) question`);
        assert.strictEqual(q.options.length, 4, `TEST G (${subj.label}) must have 4 options`);
        assert.strictEqual(q.options[q.correctIndex], q.correctAnswer, `TEST G (${subj.label}) answer verification`);
        if (!subj.allowNumerical) {
          assert.notStrictEqual(
            q.questionType,
            'numerical_calculation',
            `TEST G (${subj.label}) must NOT force numerical calculation style into non-quantitative subject`
          );
        }
      }
    }
    console.log('✅ TEST G (Cross-Subject Intelligence across 7 Subjects): Mathematics, Physics, Chemistry, Biology, History, Geography, Computer Science verified!');

    // =========================================================================
    // TEST H — Deep Topic Analysis ("what is light") + Full Markdown Concept Summary + Zero Channel/Account Branding (Vedantu, etc.)
    // =========================================================================
    const webSearchLightRes = await fetch(`${baseUrl}/api/web-search-sources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'what is light',
        resourceType: 'all'
      })
    });
    const webSearchLightData: any = await webSearchLightRes.json();
    assert.strictEqual(webSearchLightRes.ok, true, `TEST H web-search-sources failed: ${webSearchLightRes.status}`);
    const overviewMd = String(webSearchLightData?.researchBrief?.overview || '');
    assert(overviewMd.includes('###'), 'TEST H researchBrief.overview must provide structured Markdown headings');
    assert(/electromagnetic|reflection|refraction|wave/i.test(overviewMd), 'TEST H overview must explain what light is, reflection, and key features');
    assert(!/\b(vedantu|physics\s*wallah|byju|unacademy|video lecture by|presented by)\b/i.test(overviewMd), `TEST H overview leaked channel/account branding: ${overviewMd}`);

    if (Array.isArray(webSearchLightData?.sources)) {
      for (const s of webSearchLightData.sources) {
        const combinedSourceText = `${s.name || ''} ${s.summary || ''} ${s.transcription || ''}`;
        assert(
          !/\b(vedantu|physics\s*wallah|byju|unacademy|video lecture by|presented by)\b/i.test(combinedSourceText),
          `TEST H web source leaked channel/account branding: ${combinedSourceText}`
        );
      }
    }

    // Also test /api/analyze-quiz-materials with a dirty video title containing "Vedantu"
    const analyzeLightRes = await fetch(`${baseUrl}/api/analyze-quiz-materials`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        internetTopic: 'what is light',
        internetSources: [
          {
            id: 'vid-1',
            name: 'Light Reflection and Refraction Class 10 Full Chapter | Vedantu Class 9 and 10',
            summary: 'Video lecture by Vedantu explaining light reflection and refraction.'
          }
        ]
      })
    });
    const analyzeLightData: any = await analyzeLightRes.json();
    assert.strictEqual(analyzeLightRes.ok, true, `TEST H analyze-quiz-materials failed: ${analyzeLightRes.status}`);
    const analyzedSummary = String(analyzeLightData?.summary || '');
    assert(analyzedSummary.includes('###'), 'TEST H analyzed summary must contain full Markdown sections');
    assert(/reflection|refraction|electromagnetic|angle of incidence/i.test(analyzedSummary), 'TEST H analyzed summary must explain core light concepts and laws of reflection');
    assert(!/\b(vedantu|video lecture by|presented by)\b/i.test(analyzedSummary), `TEST H analyzed summary leaked Vedantu/channel name: ${analyzedSummary}`);
    for (const topic of analyzeLightData.detectedTopics || []) {
      assert(!/\b(vedantu|class 10|full chapter)\b/i.test(String(topic)), `TEST H detectedTopic leaked channel/title junk: ${topic}`);
    }

    // Generate quiz directly from this analyzed input
    const quizLightRes = await fetch(`${baseUrl}/api/generate-quiz-questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'internet',
        internetTopic: 'what is light',
        internetSources: (webSearchLightData?.sources || []).slice(0, 3),
        count: 6,
        difficulty: 'Medium',
        questionType: 'MCQ'
      })
    });
    const quizLightData: any = await quizLightRes.json();
    assert.strictEqual(quizLightRes.ok, true, `TEST H generate-quiz-questions failed: ${quizLightRes.status}`);
    assert(Array.isArray(quizLightData.questions) && quizLightData.questions.length === 6, `TEST H expected 6 light quiz questions, got ${quizLightData.questions?.length}`);
    for (const q of quizLightData.questions) {
      assertZeroSourceAnnouncements(q.question, [], 'TEST H light question');
      assertZeroSourceAnnouncements(q.explanation, [], 'TEST H light explanation');
      assert(!/\b(vedantu|video lecture by|presented by)\b/i.test(`${q.question} ${q.explanation} ${(q.options || []).join(' ')}`), 'TEST H question leaked channel name');
    }
    console.log('✅ TEST H (Deep Markdown Concept Analysis for "what is light" + Zero Channel/Vedantu Branding + Grounded Quiz): Verified!');

    console.log('\nALL ACCEPTANCE & VERIFICATION CHECKS (TESTS 1-7 AND TESTS A-H) PASSED!');
  } finally {
    serverProc.kill();
  }
}

(async () => {
  await runUnitTests();
  await runLiveServerTests();
})().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
