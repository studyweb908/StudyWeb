import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isPlaceholderScanFallbackText,
  stripPlaceholderScanLines,
  buildScanNotesSystemPrompt
} from '../AITutorContextService.js';

const BASE_URL = 'http://localhost:3000';

interface TestResult {
  name: string;
  passed: boolean;
  details?: string;
}

const results: TestResult[] = [];

async function runTest(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`✅ PASS: ${name}`);
  } catch (err: any) {
    results.push({ name, passed: false, details: err?.message || String(err) });
    console.error(`❌ FAIL: ${name} -> ${err?.message || err}`);
  }
}

async function postJson(endpoint: string, body: Record<string, any>, extraHeaders: Record<string, string> = {}) {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(body)
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function getJson(endpoint: string, extraHeaders: Record<string, string> = {}) {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json', ...extraHeaders }
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function main() {
  console.log('==================================================================');
  console.log('STUDYWEB — CROSS-DEVICE SYNC, QUIZ LINKS & SCAN QA VERIFICATION');
  console.log('==================================================================\n');

  // 1. Scan Notes placeholder detector & stripper
  await runTest('1. Scan Notes placeholder stripper removes Document Type / Core Focus boilerplate', () => {
    const legacyPlaceholder = [
      '# Scanned Study Notes',
      'Summary: This scanned study page ("Scanned Study Notes") captures visual notes, key academic concepts, and reference material across 1 page for study review.',
      '',
      '### Scanned Study Notes',
      '- **Document Type**: Scanned Study Page (1 page)',
      '- **Core Focus**: Key definitions, visual diagrams, equations, and structured class notes from "Scanned Study Notes".',
      '- **Study Takeaways**: Review the primary headings, highlighted relationships, and worked examples shown in the scan preview.'
    ].join('\n');

    assert.equal(isPlaceholderScanFallbackText(legacyPlaceholder), true);
    assert.equal(stripPlaceholderScanLines(legacyPlaceholder), '');

    const realOcr = [
      '# Thermodynamics First Law',
      'The change in internal energy equals heat added minus work done: $\\Delta U = Q - W$.',
      'Isobaric work: $W = P \\Delta V$.'
    ].join('\n');

    assert.equal(isPlaceholderScanFallbackText(realOcr), false);
    assert.ok(stripPlaceholderScanLines(realOcr).includes('\\Delta U = Q - W'));
  });

  // 2. Prompt builder omits placeholder text and enforces visual image inspection
  await runTest('2. buildScanNotesSystemPrompt omits placeholder boilerplate and blocks Document Type replies', () => {
    const placeholderText = [
      '- **Document Type**: Scanned Study Page (1 page)',
      '- **Core Focus**: Key definitions, visual diagrams, equations, and structured class notes from "Notes".'
    ].join('\n');

    const prompt = buildScanNotesSystemPrompt('ask', {
      userQuestion: 'What does this diagram show?',
      extractedText: placeholderText
    });

    assert.ok(!prompt.includes('Document Type: Scanned Study Page'));
    assert.ok(prompt.includes('Inspect BOTH the attached image visually'));
    assert.ok(prompt.includes('What does this diagram show?'));
  });

  // 3. Upsert onConflict & cloud sync safety invariants
  await runTest('3. Streak persistence uses explicit onConflict keys and monotonic merge guards', () => {
    const serverEngineSrc = fs.readFileSync(
      path.resolve('src/services/streakEngineServer.ts'),
      'utf8'
    );
    const trackerSrc = fs.readFileSync(
      path.resolve('src/services/StudyTrackerService.ts'),
      'utf8'
    );

    assert.ok(serverEngineSrc.includes('{ onConflict: "user_id,study_date" }'));
    assert.ok(serverEngineSrc.includes('{ onConflict: "user_id" }'));
    assert.ok(!serverEngineSrc.includes('if (Object.keys(state.dailyLogs).length > 0) return;'));
    assert.ok(trackerSrc.includes("{ onConflict: 'user_id,study_date' }"));
    assert.ok(trackerSrc.includes("{ onConflict: 'user_id' }"));
    assert.ok(trackerSrc.includes('hasCompletedInitialCloudSync'));
  });

  // 4. Live API: Cross-device 60-minute study session matches identically across two independent sessions
  await runTest('4. Live API: 60 minutes logged in session 1 matches identically in session 2', async () => {
    const testUserId = `sync-test-user-${Date.now()}`;
    const deviceHeaders = { 'x-studyweb-user-id': testUserId };

    // Simulate Device 1 logging a 60-minute study session (3600 seconds)
    const hbRes = await postJson(
      '/api/streaks/heartbeat',
      {
        sessionId: 'device-1-chrome',
        durationSeconds: 3600,
        isManualSession: true,
        activityType: 'study-session',
        subject: 'Physics',
        timezone: 'UTC'
      },
      deviceHeaders
    );
    assert.equal(hbRes.status, 200);
    assert.equal(hbRes.data?.streak?.todayCompletedMinutes, 60);
    assert.equal(hbRes.data?.streak?.todayCompletedSeconds, 3600);

    // Simulate Device 2 logging in with the same user ID from a separate browser/method
    const statusRes = await getJson(
      '/api/streaks/status?timezone=UTC&refresh=1',
      { 'x-studyweb-user-id': testUserId }
    );
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.data?.streak?.todayCompletedSeconds, 3600);
    assert.equal(statusRes.data?.streak?.todayCompletedMinutes, 60);
    assert.equal(statusRes.data?.streak?.qualifiedToday, true);
    assert.equal(statusRes.data?.streak?.currentStreak, 1);
    assert.equal(statusRes.data?.streak?.statistics?.totalStudyHours, 1);
  });

  // 5. Live API: Quizzes web search & analysis expose verified clickable source links
  await runTest('5. Live API: Quiz research sources and analysis return clickable source URLs', async () => {
    const searchRes = await postJson('/api/web-search-sources', {
      query: 'Photosynthesis',
      resourceType: 'all'
    });
    assert.equal(searchRes.status, 200);
    const sources: any[] = Array.isArray(searchRes.data?.sources) ? searchRes.data.sources : [];
    assert.ok(sources.length >= 2, `Expected >= 2 researched sources, got ${sources.length}`);
    for (const s of sources) {
      assert.ok(typeof s.url === 'string' && /^https?:\/\//i.test(s.url), `Missing valid url on source: ${s?.name}`);
    }
    const briefLinks: any[] = searchRes.data?.researchBrief?.sourceLinks || [];
    assert.ok(briefLinks.length >= 2, 'researchBrief.sourceLinks must include researched topic URLs');
    assert.ok(briefLinks.every((l) => /^https?:\/\//i.test(String(l.url || ''))));

    const analyzeRes = await postJson('/api/analyze-quiz-materials', {
      internetTopic: 'Photosynthesis',
      internetSources: sources.slice(0, 3)
    });
    assert.equal(analyzeRes.status, 200);
    assert.ok(Array.isArray(analyzeRes.data?.sourceLinks) && analyzeRes.data.sourceLinks.length >= 2);
  });

  // 6. Live API: Scan Notes Q&A never echoes "Document Type / Core Focus" and answers OCR SVG/text directly
  await runTest('6. Live API: /api/ocr/lens-ask never returns Document Type / Core Focus boilerplate', async () => {
    const legacyPlaceholder = [
      '# Scanned Study Notes',
      '- **Document Type**: Scanned Study Page (1 page)',
      '- **Core Focus**: Key definitions, visual diagrams, equations, and structured class notes from "Physics Notes".',
      '- **Study Takeaways**: Review the primary headings, highlighted relationships, and worked examples shown in the scan preview.'
    ].join('\n');

    const qaRes1 = await postJson('/api/ocr/lens-ask', {
      mode: 'ask',
      extractedText: legacyPlaceholder,
      question: 'Explain it'
    });
    assert.equal(qaRes1.status, 200);
    const ans1 = String(qaRes1.data?.answer || '');
    assert.ok(ans1.length > 15);
    assert.ok(!/document type\s*:/i.test(ans1), `Answer must not leak Document Type metadata: ${ans1}`);
    assert.ok(!/core focus\s*:/i.test(ans1), `Answer must not leak Core Focus metadata: ${ans1}`);

    // Now test an actual image containing text (SVG data base64) when asking a question with placeholder extractedText
    const svgWithText = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="120"><text x="10" y="40">Newton Second Law states F = m a where F is force and a is acceleration.</text></svg>',
      'utf8'
    ).toString('base64');

    const qaRes2 = await postJson('/api/ocr/lens-ask', {
      mode: 'ask',
      fileBase64: svgWithText,
      fileMimeType: 'image/svg+xml',
      extractedText: legacyPlaceholder,
      question: 'What equation relates force and acceleration?'
    });
    assert.equal(qaRes2.status, 200);
    const ans2 = String(qaRes2.data?.answer || '');
    assert.ok(!/document type\s*:/i.test(ans2), `Answer must not leak Document Type: ${ans2}`);
    assert.ok(ans2.includes('F = m a'), `Expected direct equation answer from image content, got: ${ans2}`);
  });

  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.filter((r) => !r.passed).length;

  console.log('\n==================================================================');
  console.log(`SUMMARY: ${passedCount}/${results.length} tests passed, ${failedCount} failed.`);
  console.log('==================================================================');

  if (failedCount > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Unhandled test runner error:', err);
  process.exit(1);
});
