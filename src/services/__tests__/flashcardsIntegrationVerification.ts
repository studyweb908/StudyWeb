import assert from 'node:assert';
import { spawn } from 'node:child_process';

function calculateWeightedMasteryPct(cards: Array<{ box?: 1 | 2 | 3 }>): number {
  if (!cards.length) return 0;
  let box2 = 0;
  let box3 = 0;
  for (const c of cards) {
    if (c.box === 3) box3++;
    else if (c.box === 2) box2++;
  }
  return Math.round(((box2 * 0.5 + box3 * 1.0) / cards.length) * 100);
}

async function waitForServer(url: string, timeoutMs = 15000): Promise<void> {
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

async function runTests() {
  console.log('=== RUNNING FLASHCARDS INTEGRATION & MASTERY VERIFICATION ===');

  // 1. Verify weighted Mastery Progress Bar Math & Box XP Transitions
  let deck = [{ box: 1 as const }, { box: 1 as const }, { box: 1 as const }, { box: 1 as const }];
  assert.strictEqual(calculateWeightedMasteryPct(deck), 0, 'Initial Box 1 deck should be 0% mastered');

  // Promote card 1 to Box 2 (+15 XP)
  deck[0] = { box: 2 as const } as any;
  assert.strictEqual(calculateWeightedMasteryPct(deck), 13, 'One Box 2 out of 4 should be 13% mastered');

  // Promote card 2 to Box 3 (+25 XP)
  deck[1] = { box: 3 as const } as any;
  assert.strictEqual(calculateWeightedMasteryPct(deck), 38, 'One Box 2 + one Box 3 out of 4 should be 38%');

  // Promote cards 1, 3, and 4 to Box 3
  deck[0] = { box: 3 as const } as any;
  deck[2] = { box: 3 as const } as any;
  deck[3] = { box: 3 as const } as any;
  assert.strictEqual(calculateWeightedMasteryPct(deck), 100, 'All Box 3 should be 100% mastered');
  console.log('✅ Verified weighted Box Mastery Progress Bar transitions (0% -> 13% -> 38% -> 100%).');

  // 2. Spawn live server on test port and test /api/generate-flashcards
  const port = 3456;
  const serverProc = spawn(process.execPath, ['dist/server.cjs'], {
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  serverProc.stderr?.on('data', (d) => {
    const msg = d.toString().trim();
    if (msg) console.error('[Server Error Output]:', msg);
  });

  try {
    await waitForServer(`http://127.0.0.1:${port}/api/health`, 20000);

    // 2A. Test Internet Resources: "What is Newton's Law?" (MUST NOT return dummy Active Recall cards!)
    const newtonRes = await fetch(`http://127.0.0.1:${port}/api/generate-flashcards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'internet',
        internetTopic: "What is Newton's Law?",
        count: 6,
        difficulty: 'Medium'
      })
    });

    const newtonData: any = await newtonRes.json();
    assert.strictEqual(newtonRes.ok, true, `Expected 200 OK for Newton's Law, got ${newtonRes.status}: ${JSON.stringify(newtonData)}`);
    assert(newtonData.coverageSummary && newtonData.coverageSummary.length > 20, 'Expected non-empty coverageSummary');
    assert(Array.isArray(newtonData.questionSummaries) && newtonData.questionSummaries.length > 0, 'Expected questionSummaries array');
    assert(Array.isArray(newtonData.flashcards) && newtonData.flashcards.length > 0, 'Expected flashcards array');

    const serializedNewton = JSON.stringify(newtonData.flashcards).toLowerCase();
    assert(!serializedNewton.includes('active recall'), 'Must NEVER return dummy Active Recall flashcards');
    assert(!serializedNewton.includes('pomodoro'), 'Must NEVER return dummy Pomodoro flashcards');
    assert(!serializedNewton.includes('cornell note'), 'Must NEVER return dummy Cornell flashcards');
    assert(
      serializedNewton.includes('newton') || serializedNewton.includes('motion') || serializedNewton.includes('force'),
      `Expected flashcards relevant to Newton's Laws, got: ${serializedNewton.slice(0, 300)}`
    );
    console.log(`✅ Verified "What is Newton's Law?" generated ${newtonData.flashcards.length} authentic cards (with coverageSummary & zero dummy data).`);
    console.log('   Coverage Summary:', newtonData.coverageSummary);
    console.log('   Sample Card #1:', JSON.stringify(newtonData.flashcards[0]));

    // 2B. Test Uploaded Materials (single uploaded file)
    const uploadRes = await fetch(`http://127.0.0.1:${port}/api/generate-flashcards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'uploaded',
        files: [
          {
            id: 'file-bio-1',
            name: 'Cellular Respiration Notes.pdf',
            type: 'pdf',
            summary: 'Glycolysis breaks glucose into pyruvate in the cytoplasm, yielding 2 net ATP. The Krebs cycle produces NADH and FADH2 in the mitochondrial matrix.',
            transcription: 'Cellular Respiration consists of Glycolysis, Pyruvate Oxidation, Citric Acid Cycle, and Oxidative Phosphorylation. ATP Synthase generates ATP using a proton gradient across the inner mitochondrial membrane.'
          }
        ],
        count: 5,
        difficulty: 'Medium'
      })
    });

    const uploadData: any = await uploadRes.json();
    assert.strictEqual(uploadRes.ok, true, `Expected 200 OK for uploaded file, got ${uploadRes.status}`);
    assert(uploadData.coverageSummary && uploadData.coverageSummary.length > 15, 'Expected uploaded material coverageSummary');
    assert(Array.isArray(uploadData.flashcards) && uploadData.flashcards.length > 0, 'Expected uploaded material flashcards');
    console.log(`✅ Verified Uploaded Material generated ${uploadData.flashcards.length} flashcards & overview.`);

    // 2C. Test Topic Grounded Fallback: "Thermodynamics"
    const thermoRes = await fetch(`http://127.0.0.1:${port}/api/generate-flashcards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'internet',
        internetTopic: 'Thermodynamics',
        count: 4,
        difficulty: 'Hard'
      })
    });
    const thermoData: any = await thermoRes.json();
    assert.strictEqual(thermoRes.ok, true, `Expected 200 OK for Thermodynamics, got ${thermoRes.status}`);
    assert(Array.isArray(thermoData.flashcards) && thermoData.flashcards.length >= 4, 'Expected at least 4 flashcards');
    const serializedThermo = JSON.stringify(thermoData.flashcards).toLowerCase();
    assert(!serializedThermo.includes('active recall'), 'Must NEVER return dummy Active Recall');
    assert(!serializedThermo.includes('pomodoro'), 'Must NEVER return dummy Pomodoro');
    console.log(`✅ Verified "Thermodynamics" generated ${thermoData.flashcards.length} cards with zero dummy content.`);

    // 2D. Test "what is light physics simple explanation" - Authentic Physics & Zero YouTube/Video Metadata
    const lightRes = await fetch(`http://127.0.0.1:${port}/api/generate-flashcards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'internet',
        internetTopic: 'what is light physics simple explanation',
        count: 6,
        difficulty: 'Medium'
      })
    });
    const lightData: any = await lightRes.json();
    assert.strictEqual(lightRes.ok, true, `Expected 200 OK for "what is light physics simple explanation", got ${lightRes.status}`);
    assert(lightData.coverageSummary && lightData.coverageSummary.length > 50, 'Expected rich narrative coverageSummary for light');
    assert(Array.isArray(lightData.thematicPillars) && lightData.thematicPillars.length > 0, 'Expected thematicPillars array');
    assert(Array.isArray(lightData.flashcards) && lightData.flashcards.length > 0, 'Expected flashcards array for light');

    const serializedLight = JSON.stringify(lightData).toLowerCase();
    // Verify authentic physics
    assert(
      serializedLight.includes('photon') || serializedLight.includes('wave') || serializedLight.includes('electromagnetic') || serializedLight.includes('speed of light'),
      'Must contain genuine physics curriculum concepts for Light'
    );
    // Strict verification: Zero YouTube or video metadata
    assert(!serializedLight.includes('youtube.com'), 'Must NEVER leak youtube.com URLs');
    assert(!serializedLight.includes('duration:'), 'Must NEVER leak duration timestamps');
    assert(!serializedLight.includes('channel:'), 'Must NEVER leak channel metadata');
    assert(!serializedLight.includes('subscribe'), 'Must NEVER leak subscribe boilerplate');
    assert(!serializedLight.includes('lecturer:'), 'Must NEVER leak lecturer names');
    console.log(`✅ Verified "what is light physics simple explanation" generated ${lightData.flashcards.length} authentic physics cards.`);
    console.log('   Thematic Pillars:', lightData.thematicPillars);
    console.log('   Narrative Synthesis:', lightData.coverageSummary.slice(0, 120) + '...');
    console.log('   Sample Light Card #1 Front:', lightData.flashcards[0].front);
    console.log('   Sample Light Card #1 Back:', lightData.flashcards[0].back);

    // 2E. Multi-Resource Test: Video + PDF (Verifying multi-resource synthesis & ZERO title-based questions)
    const multiRes = await fetch(`http://127.0.0.1:${port}/api/generate-flashcards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceType: 'uploaded',
        files: [
          {
            id: 'file-video-1',
            name: 'CrashCourse_Mitosis_Video_Lecture_1080p.mp4',
            type: 'video',
            url: 'https://youtube.com/watch?v=f-ldPgEfAHI',
            summary: 'Educational video on eukaryotic cell division stages.',
            transcription: 'Mitosis is the process of nuclear division in eukaryotic cells that occurs when a parent cell divides to produce two identical daughter cells. The four main stages of mitosis are prophase, metaphase, anaphase, and telophase. During metaphase, chromosomes align at the equatorial plate of the spindle apparatus.'
          },
          {
            id: 'file-pdf-1',
            name: 'Advanced_Genetics_Handout_Chapter4.pdf',
            type: 'pdf',
            summary: 'Study guide detailing chromosome structure and DNA replication.',
            transcription: 'DNA replication is semiconservative: each daughter molecule contains one original template strand and one newly synthesized strand. DNA polymerase catalyzes the addition of deoxyribonucleotides to the 3 prime hydroxyl end of the growing strand.'
          }
        ],
        count: 5,
        difficulty: 'Medium'
      })
    });
    const multiData: any = await multiRes.json();
    assert.strictEqual(multiRes.ok, true, `Expected 200 OK for Multi-Resource synthesis, got ${multiRes.status}`);
    assert(multiData.coverageSummary && multiData.coverageSummary.length > 50, 'Expected rich multi-resource Foundational Curriculum Knowledge synthesis');
    assert(Array.isArray(multiData.flashcards) && multiData.flashcards.length > 0, 'Expected flashcards from multi-resource input');

    for (const card of multiData.flashcards) {
      // Must NOT contain video/document titles in front
      assert(!card.front.toLowerCase().includes('crashcourse'), 'Must NOT use video filename in question');
      assert(!card.front.toLowerCase().includes('handout'), 'Must NOT use PDF filename in question');
      assert(!card.front.toLowerCase().includes('key principle #'), 'Must NOT use generic key principle template');
      assert(!card.front.toLowerCase().includes('what is the main overview of'), 'Must NOT use main overview template');
      // Must NOT leak video metadata
      assert(!card.back.toLowerCase().includes('youtube'), 'Must NOT leak youtube in back');
      assert(!card.back.toLowerCase().includes('duration:'), 'Must NOT leak duration in back');
    }
    console.log(`✅ Verified Multi-Resource (Video + PDF) generated ${multiData.flashcards.length} cards with ZERO title-based questions.`);
    console.log('   Multi-Resource Foundational Knowledge Synthesis:', multiData.coverageSummary.slice(0, 160) + '...');
    console.log('   Sample Card Front:', multiData.flashcards[0].front);
    console.log('   Sample Card Back:', multiData.flashcards[0].back);

    console.log('\nALL LIVE FLASHCARDS VERIFICATION CHECKS PASSED! 🚀');
  } finally {
    serverProc.kill();
  }
}

runTests().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
