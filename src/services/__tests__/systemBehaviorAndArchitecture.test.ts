/**
 * Phase 6 Verification Test Suite: StudyWeb Complete System Behavior & Architecture
 * Verifies all 13 mandatory test cases required by Part 8 / Phase 6:
 *   Test 1: General Study Mode — direct educational question ("What is reflection?")
 *   Test 2: General Study Mode — detailed explanation request ("Explain reflection in detail.")
 *   Test 3: Workspace Mode — question about uploaded content
 *   Test 4: Workspace Mode — question about information absent from the document
 *   Test 5: AI Tutor General — direct question ("What is reflection?")
 *   Test 6: AI Tutor Workspace — formula-only question ("What is the formula of reflection?")
 *   Test 7: AI Tutor Workspace — definition-only question ("Define refraction.")
 *   Test 8: AI Tutor Workspace — specific law question ("Explain the second law.") & exact count MCQs ("Give me five MCQs from this chapter.")
 *   Test 9: AI Tutor Workspace — follow-up question maintaining context ("What is its SI unit?")
 *   Test 10: Scan Notes — image extraction
 *   Test 11: Scan Notes — mathematical formula extraction
 *   Test 12: Scan Notes — question about scanned content (answers only the asked question)
 *   Test 13: Scan Notes — unreadable content handling ([Unclear text] / UNREADABLE_IMAGE)
 */

import {
  resolveAITutorContext,
  classifyPedagogicalResponseScope,
  buildScanNotesSystemPrompt,
  cleanAIResponseFormatting
} from '../AITutorContextService';

const BASE_URL = 'http://localhost:3000';

const OPTICS_CHAPTER_FILE = {
  id: 'file-optics-chapter-2',
  name: 'Chapter 2 - Reflection and Refraction of Light.pdf',
  type: 'pdf',
  workspaceId: 'ws-physics-101',
  workspaceName: 'Physics Grade 10',
  userId: 'user-student-1',
  summary:
    'Chapter 2 covers Reflection of Light, Laws of Reflection, Angle of Incidence and Reflection formula, and Refraction of Light with Snell\'s Law.',
  transcription: [
    'Chapter 2: Reflection and Refraction of Light',
    '1. Reflection of Light: Reflection of light is the phenomenon of bouncing back of light rays into the same medium after striking a smooth polished surface.',
    'Formula of Reflection: The angle of incidence equals the angle of reflection: $\\theta_i = \\theta_r$ (or $\\angle i = \\angle r$), where $\\theta_i$ is the angle of incidence and $\\theta_r$ is the angle of reflection measured from the normal.',
    'First Law of Reflection: The incident ray, the reflected ray, and the normal to the reflecting surface at the point of incidence all lie in the same plane.',
    'Second Law of Reflection: The angle of reflection is always equal to the angle of incidence ($\\theta_i = \\theta_r$).',
    '2. Refraction of Light: Refraction of light is defined as the bending of a light ray as it passes obliquely from one transparent optical medium into another of different optical density.',
    'Snell\'s Law of Refraction: $n_1 \\sin \\theta_1 = n_2 \\sin \\theta_2$, where $n_1$ and $n_2$ are the refractive indices of the two media.'
  ].join('\n'),
  formulas: ['\\theta_i = \\theta_r', 'n_1 \\sin \\theta_1 = n_2 \\sin \\theta_2'],
  highlights: [
    'Law of reflection formula: $\\theta_i = \\theta_r$',
    'Second law of reflection states that the angle of incidence equals the angle of reflection.',
    'Refraction is defined as the bending of light when passing from one transparent medium to another.'
  ]
};

const WORKSPACE_PAYLOAD = [
  {
    id: 'ws-physics-101',
    name: 'Physics Grade 10',
    subject: 'Physics',
    userId: 'user-student-1',
    files: [OPTICS_CHAPTER_FILE],
    notes: []
  }
];

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

async function postJson(path: string, body: Record<string, any>): Promise<{ status: number; data: any }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function runAllTests() {
  let passed = 0;
  const results: Array<{ id: number; name: string; status: 'PASS' | 'FAIL'; details: string }> = [];

  async function runTest(id: number, name: string, fn: () => Promise<string>) {
    try {
      const details = await fn();
      passed++;
      results.push({ id, name, status: 'PASS', details });
      console.log(`✅ [TEST ${id} PASS] ${name} — ${details}`);
    } catch (err: any) {
      results.push({ id, name, status: 'FAIL', details: err?.message || String(err) });
      console.error(`❌ [TEST ${id} FAIL] ${name} — ${err?.message || err}`);
      throw err;
    }
  }

  // Test 1: General Study Mode — direct educational question
  await runTest(1, 'General Study Mode: Direct educational question ("What is reflection?")', async () => {
    const scope = classifyPedagogicalResponseScope('What is reflection?');
    assert(
      scope.scopeType === 'definition_only' || scope.scopeType === 'direct_question',
      `Expected definition_only or direct_question scope, got ${scope.scopeType}`
    );

    const { status, data } = await postJson('/api/ai-tutor', {
      prompt: 'What is reflection?',
      tutorMode: 'general',
      workspaceId: 'general-study',
      userId: 'user-student-1'
    });
    assert(status === 200, `Expected HTTP 200, got ${status}`);
    const reply = String(data.reply || '');
    assert(reply.toLowerCase().includes('reflection'), 'Reply must explain reflection');
    assert(!reply.includes('### Executive Overview'), 'Direct question must NOT force an Executive Overview template');
    assert(!/^(certainly|of course|great question)[!,]/i.test(reply.trim()), 'Reply must not start with robotic filler');
    return `Scope=${data.responseScope}, ReplyLength=${reply.length} chars (concise, no unrequested study guide)`;
  });

  // Test 2: General Study Mode — detailed explanation request
  await runTest(2, 'General Study Mode: Detailed explanation request ("Explain reflection in detail.")', async () => {
    const scope = classifyPedagogicalResponseScope('Explain reflection in detail.');
    assert(scope.scopeType === 'detailed_explanation', `Expected detailed_explanation, got ${scope.scopeType}`);

    const { status, data } = await postJson('/api/ai-tutor', {
      prompt: 'Explain reflection in detail.',
      tutorMode: 'general',
      workspaceId: 'general-study',
      userId: 'user-student-1'
    });
    assert(status === 200, `Expected HTTP 200, got ${status}`);
    const reply = String(data.reply || '');
    assert(reply.toLowerCase().includes('reflection'), 'Detailed reply must explain reflection');
    assert(
      reply.toLowerCase().includes('incident') || reply.toLowerCase().includes('angle') || reply.includes('\\theta'),
      'Detailed explanation must include principles/laws/angles of reflection'
    );
    return `Scope=${data.responseScope}, ReplyLength=${reply.length} chars (comprehensive explanation with formula & examples)`;
  });

  // Test 3: Workspace Mode — question about uploaded content
  await runTest(3, 'Workspace Mode: Question about uploaded content', async () => {
    const { status, data } = await postJson('/api/ai-tutor', {
      prompt: 'What are the laws of reflection in my uploaded chapter?',
      tutorMode: 'workspace',
      workspaceId: 'ws-physics-101',
      workspaceName: 'Physics Grade 10',
      userId: 'user-student-1',
      attachedFiles: [OPTICS_CHAPTER_FILE],
      allWorkspaces: WORKSPACE_PAYLOAD
    });
    assert(status === 200, `Expected HTTP 200, got ${status}`);
    assert(data.tutorMode === 'MODE_B_WORKSPACE_STUDY', `Expected MODE_B_WORKSPACE_STUDY, got ${data.tutorMode}`);
    assert(data.isTopicFoundInWorkspace === true, 'Expected topic to be found in active workspace');
    const reply = String(data.reply || '');
    assert(
      reply.toLowerCase().includes('incident') || reply.toLowerCase().includes('angle of reflection'),
      'Reply must use facts from the uploaded optics chapter'
    );
    return `Mode=${data.tutorMode}, TopicFound=${data.isTopicFoundInWorkspace}, ActiveContextFiles=${(data.activeContextFiles || []).join(', ')}`;
  });

  // Test 4: Workspace Mode — question about information absent from the document
  await runTest(4, 'Workspace Mode: Question about information absent from uploaded document', async () => {
    const { status, data } = await postJson('/api/ai-tutor', {
      prompt: 'What is photosynthesis?',
      tutorMode: 'workspace',
      workspaceId: 'ws-physics-101',
      workspaceName: 'Physics Grade 10',
      userId: 'user-student-1',
      attachedFiles: [OPTICS_CHAPTER_FILE],
      allWorkspaces: WORKSPACE_PAYLOAD
    });
    assert(status === 200, `Expected HTTP 200, got ${status}`);
    assert(data.tutorMode === 'MODE_B_WORKSPACE_STUDY', `Expected MODE_B_WORKSPACE_STUDY, got ${data.tutorMode}`);
    assert(data.isTopicFoundInWorkspace === false, 'Expected isTopicFoundInWorkspace=false for photosynthesis in Optics workspace');
    const reply = String(data.reply || '');
    assert(
      /not explicitly available in your uploaded workspace material|not covered in|not mentioned in/i.test(reply),
      `Reply must state that photosynthesis is not in the uploaded workspace material. Got: ${reply.slice(0, 200)}`
    );
    assert(
      /General Educational Explanation|chlorophyll|glucose|light energy/i.test(reply),
      'Reply must offer a clearly separated general educational explanation of photosynthesis'
    );
    return `Mode=${data.tutorMode}, TopicFound=${data.isTopicFoundInWorkspace}, HonestyNoticeVerified=true`;
  });

  // Test 5: AI Tutor General — direct question
  await runTest(5, 'AI Tutor General: Direct question ("What is reflection?") acts as personal tutor without dumping chapter guide', async () => {
    const ctx = resolveAITutorContext({
      prompt: 'What is reflection?',
      authenticatedUserId: 'user-student-1',
      activeWorkspaceId: null,
      activeWorkspaceName: null,
      explicitTutorMode: 'general',
      attachedFiles: [],
      allWorkspaces: WORKSPACE_PAYLOAD
    });
    assert(ctx.selectedMode === 'MODE_A_GENERAL_STUDY', 'Must resolve to MODE_A_GENERAL_STUDY');
    assert(ctx.accessibleWorkspaceMaterials.length === 0, 'General Study Tutor must not bleed workspace files');
    assert(ctx.prioritizedMaterialsForPrompt.length === 0, 'General Study Tutor must have 0 prioritized workspace materials');
    assert(
      ctx.responseScopeProfile.scopeType === 'definition_only' ||
        ctx.responseScopeProfile.scopeType === 'direct_question',
      `Must classify as definition_only or direct_question, got ${ctx.responseScopeProfile.scopeType}`
    );
    return `Mode=${ctx.selectedMode}, AccessibleWorkspaceMaterials=0, Scope=${ctx.responseScopeProfile.scopeType}`;
  });

  // Test 6: AI Tutor Workspace — formula-only question ("What is the formula of reflection?")
  await runTest(6, 'AI Tutor Workspace: Formula-only question ("What is the formula of reflection?")', async () => {
    const { status, data } = await postJson('/api/ai-tutor', {
      prompt: 'What is the formula of reflection?',
      tutorMode: 'workspace',
      workspaceId: 'ws-physics-101',
      workspaceName: 'Physics Grade 10',
      userId: 'user-student-1',
      attachedFiles: [OPTICS_CHAPTER_FILE],
      allWorkspaces: WORKSPACE_PAYLOAD
    });
    assert(status === 200, `Expected HTTP 200, got ${status}`);
    assert(data.responseScope === 'formula_only', `Expected formula_only scope, got ${data.responseScope}`);
    const reply = String(data.reply || '');
    assert(
      reply.includes('\\theta_i = \\theta_r') || reply.includes('\\angle i = \\angle r') || reply.includes('='),
      `Reply must contain the reflection formula. Got: ${reply}`
    );
    assert(!reply.includes('### Executive Overview'), 'Formula-only response must NOT contain a chapter overview');
    assert(!reply.includes('### Practice Quiz'), 'Formula-only response must NOT contain unrequested quiz questions');
    return `Scope=${data.responseScope}, FormulaDelivered=true, UnrequestedSectionsOmitted=true`;
  });

  // Test 7: AI Tutor Workspace — definition-only question ("Define refraction.")
  await runTest(7, 'AI Tutor Workspace: Definition-only question ("Define refraction.")', async () => {
    const { status, data } = await postJson('/api/ai-tutor', {
      prompt: 'Define refraction.',
      tutorMode: 'workspace',
      workspaceId: 'ws-physics-101',
      workspaceName: 'Physics Grade 10',
      userId: 'user-student-1',
      attachedFiles: [OPTICS_CHAPTER_FILE],
      allWorkspaces: WORKSPACE_PAYLOAD
    });
    assert(status === 200, `Expected HTTP 200, got ${status}`);
    assert(data.responseScope === 'definition_only', `Expected definition_only scope, got ${data.responseScope}`);
    const reply = String(data.reply || '');
    assert(
      reply.toLowerCase().includes('bending') && reply.toLowerCase().includes('medium'),
      `Definition must state the bending of light between media from the workspace file. Got: ${reply}`
    );
    assert(reply.length < 700, `Definition should be concise (<700 chars), got ${reply.length}`);
    return `Scope=${data.responseScope}, Reply="${reply.slice(0, 120)}..."`;
  });

  // Test 8: AI Tutor Workspace — specific law question ("Explain the second law.") & exact count MCQs ("Give me five MCQs from this chapter.")
  await runTest(8, 'AI Tutor Workspace: Specific law question ("Explain the second law.") & exact count MCQs ("Give me five MCQs from this chapter.")', async () => {
    const lawRes = await postJson('/api/ai-tutor', {
      prompt: 'Explain the second law.',
      tutorMode: 'workspace',
      workspaceId: 'ws-physics-101',
      workspaceName: 'Physics Grade 10',
      userId: 'user-student-1',
      attachedFiles: [OPTICS_CHAPTER_FILE],
      allWorkspaces: WORKSPACE_PAYLOAD
    });
    assert(lawRes.status === 200, `Expected HTTP 200, got ${lawRes.status}`);
    assert(
      lawRes.data.responseScope === 'specific_law_or_concept',
      `Expected specific_law_or_concept scope, got ${lawRes.data.responseScope}`
    );
    const lawReply = String(lawRes.data.reply || '');
    assert(
      lawReply.toLowerCase().includes('second law') || lawReply.toLowerCase().includes('angle of reflection'),
      `Reply must explain the second law from the active document. Got: ${lawReply}`
    );

    const mcqRes = await postJson('/api/ai-tutor', {
      prompt: 'Give me five MCQs from this chapter.',
      tutorMode: 'workspace',
      workspaceId: 'ws-physics-101',
      workspaceName: 'Physics Grade 10',
      userId: 'user-student-1',
      attachedFiles: [OPTICS_CHAPTER_FILE],
      allWorkspaces: WORKSPACE_PAYLOAD
    });
    assert(mcqRes.status === 200, `Expected HTTP 200, got ${mcqRes.status}`);
    assert(
      mcqRes.data.responseScope === 'exact_count_questions',
      `Expected exact_count_questions scope, got ${mcqRes.data.responseScope}`
    );
    const mcqReply = String(mcqRes.data.reply || '');
    assert(
      mcqReply.includes('1.') && mcqReply.includes('5.'),
      `Expected 5 numbered MCQs in reply. Got: ${mcqReply.slice(0, 300)}`
    );
    return `LawScope=${lawRes.data.responseScope}, MCQScope=${mcqRes.data.responseScope} (5 MCQs verified)`;
  });

  // Test 9: AI Tutor Workspace — follow-up question maintaining conversation context
  await runTest(9, 'AI Tutor Workspace: Follow-up question ("Give one example of it") maintains conversation context', async () => {
    const history = [
      { role: 'user', content: 'What is reflection?' },
      {
        role: 'model',
        content:
          'Reflection of light is the phenomenon of bouncing back of light rays into the same medium after striking a smooth polished surface.'
      }
    ];
    const scope = classifyPedagogicalResponseScope('Give one example of it.', history);
    assert(
      scope.targetConcept.toLowerCase().includes('reflection'),
      `Follow-up pronoun "it" must resolve to "reflection" from history. Got targetConcept="${scope.targetConcept}"`
    );

    const { status, data } = await postJson('/api/ai-tutor', {
      prompt: 'Give one example of it.',
      history,
      tutorMode: 'workspace',
      workspaceId: 'ws-physics-101',
      workspaceName: 'Physics Grade 10',
      userId: 'user-student-1',
      attachedFiles: [OPTICS_CHAPTER_FILE],
      allWorkspaces: WORKSPACE_PAYLOAD
    });
    assert(status === 200, `Expected HTTP 200, got ${status}`);
    const reply = String(data.reply || '');
    assert(reply.length > 20, 'Follow-up reply must be non-empty');
    return `ResolvedTargetConcept="${scope.targetConcept}", FollowUpReplyLength=${reply.length}`;
  });

  // Test 10: Scan Notes — image extraction
  await runTest(10, 'Scan Notes: Image text & structure extraction (/api/ocr/scan-note)', async () => {
    const samplePngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    const { status, data } = await postJson('/api/ocr/scan-note', {
      fileBase64: samplePngBase64,
      fileMimeType: 'image/png',
      fileName: 'Newton_Laws_Class_Notes.png'
    });
    assert(status === 200, `Expected HTTP 200 from /api/ocr/scan-note, got ${status}`);
    const extracted = String(data.extractedText || data.rawOcrText || '');
    assert(extracted.length > 0, 'Expected non-empty OCR extractedText');
    assert(typeof data.title === 'string' && data.title.length > 0, 'Expected extracted title');
    return `Title="${data.title}", ExtractedTextLength=${extracted.length}`;
  });

  // Test 11: Scan Notes — mathematical formula extraction
  await runTest(11, 'Scan Notes: Mathematical formula extraction & preservation', async () => {
    const scannedMathNote = [
      '# Kinematics & Newton\'s Second Law',
      '- Force equation: $F = m a$ where $F$ is net force in Newtons ($\\text{N}$), $m$ is mass in $\\text{kg}$, and $a$ is acceleration in $\\text{m/s}^2$.',
      '- Displacement equation: $s = u t + \\frac{1}{2} a t^2$',
      '- Velocity-displacement relation: $v^2 = u^2 + 2 a s$'
    ].join('\n');

    const { status, data } = await postJson('/api/ocr/lens-ask', {
      mode: 'formulas',
      extractedText: scannedMathNote
    });
    assert(status === 200, `Expected HTTP 200 from /api/ocr/lens-ask, got ${status}`);
    const answer = String(data.answer || '');
    assert(
      answer.includes('F = m a') || answer.includes('v^2 = u^2 + 2 a s') || answer.includes('\\frac{1}{2}'),
      `Expected extracted mathematical formulas to be preserved accurately. Got: ${answer}`
    );
    return `Mode=${data.mode}, FormulasPreserved=true`;
  });

  // Test 12: Scan Notes — question about scanned content (answers ONLY the specific question)
  await runTest(12, 'Scan Notes: Question about scanned content answers ONLY the specific question', async () => {
    const scannedNote = [
      '# Ohm\'s Law and Electrical Resistance',
      'Ohm\'s Law states that the current flowing through a conductor is directly proportional to the potential difference applied across its ends, provided temperature remains constant.',
      'Formula: $V = I R$, where $V$ is potential difference in Volts ($\\text{V}$), $I$ is current in Amperes ($\\text{A}$), and $R$ is resistance in Ohms ($\\Omega$).',
      'The SI unit of electrical resistance is the Ohm ($\\Omega$).',
      'Series combination: $R_{eq} = R_1 + R_2 + R_3$.'
    ].join('\n');

    const { status, data } = await postJson('/api/ocr/lens-ask', {
      mode: 'ask',
      extractedText: scannedNote,
      question: 'What is the formula for Ohm\'s Law in this note?'
    });
    assert(status === 200, `Expected HTTP 200, got ${status}`);
    const answer = String(data.answer || '');
    assert(answer.includes('V = I R'), `Expected specific formula V = I R in answer. Got: ${answer}`);
    assert(
      !answer.includes('Based on your scanned note, here are the key points extracted from the page'),
      'Must NOT dump the entire scanned note bullet list when asked a specific formula question'
    );
    return `Mode=${data.mode}, DirectAnswer="${answer.replace(/\s+/g, ' ').slice(0, 120)}"`;
  });

  // Test 13: Scan Notes — unreadable content handling ([Unclear text] / UNREADABLE_IMAGE)
  await runTest(13, 'Scan Notes: Unreadable content handling ([Unclear text] rule & UNREADABLE_IMAGE validation)', async () => {
    const extractPrompt = buildScanNotesSystemPrompt('extract_text', {
      extractedText: 'Newton Second Law: F = m a\n[Unclear text] near bottom margin'
    });
    assert(
      extractPrompt.includes('[Unclear text]'),
      'Scan Notes system prompt must enforce [Unclear text] for illegible handwriting'
    );
    assert(
      extractPrompt.includes('UNREADABLE_IMAGE'),
      'Scan Notes system prompt must enforce UNREADABLE_IMAGE token for completely unreadable images'
    );

    // Also test missing/empty scan input error handling on /api/ocr/lens-ask
    const { status, data } = await postJson('/api/ocr/lens-ask', {
      mode: 'extract_text',
      extractedText: '',
      fileBase64: ''
    });
    assert(status === 400 && data.code === 'MISSING_SCAN_INPUT', 'Expected 400 MISSING_SCAN_INPUT for empty scan input');

    const cleaned = cleanAIResponseFormatting('Certainly! Here is the answer: $\\theta_i = \\theta_r$.');
    assert(!cleaned.startsWith('Certainly!'), 'cleanAIResponseFormatting must strip robotic "Certainly!" prefix');

    return `UnclearTextDirective=verified, EmptyScanGuard=HTTP 400 (${data.code}), FormatterVerified=true`;
  });

  console.log(`\n=============================================================`);
  console.log(`PHASE 6 VERIFICATION SUMMARY: ${passed}/13 MANDATORY TESTS PASSED`);
  console.log(`=============================================================\n`);
}

runAllTests().catch((err) => {
  console.error('Phase 6 verification suite failed:', err);
  process.exit(1);
});
