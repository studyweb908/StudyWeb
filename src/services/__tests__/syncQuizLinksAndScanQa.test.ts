import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isPlaceholderScanFallbackText,
  stripPlaceholderScanLines,
  buildScanNotesSystemPrompt
} from '../AITutorContextService.js';
import {
  cleanSourceAnnouncements,
  stripVideoAndScraperJunk
} from '../studyGenerationEngine.js';
import { TranscriptProcessor } from '../TranscriptProcessor.js';
import { generateReliableStudyFallback } from '../studyMaterialPipeline.js';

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
  await runTest('3. Streak persistence uses explicit onConflict keys server-side and avoids browser CORS queries', () => {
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
    assert.ok(!trackerSrc.includes(".from('study_daily_logs')"));
    assert.ok(!trackerSrc.includes(".from('study_streak_settings')"));
    assert.ok(trackerSrc.includes('/api/streaks/status'));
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

  // 7. Unit: Sanitize multi-word YouTube titles, channel names & boilerplate while preserving concepts/primary docs
  await runTest('7. Unit: Video titles, channels & boilerplate stripped from summaries while preserving subject terms', () => {
    const raw = [
      'Video Title: Quantum Entanglement Explained Simply',
      'Educator / Creator: Veritasium',
      'Video URL: https://www.youtube.com/watch?v=abc123xyz00',
      'According to Quantum Entanglement Explained Simply, in this video Veritasium explains Bell inequalities and correlated spin measurements.',
      'Uploaded video resource indexed in your study workspace.'
    ].join('\n');

    const cleaned = cleanSourceAnnouncements(
      stripVideoAndScraperJunk(raw),
      ['Quantum Entanglement Explained Simply', 'Veritasium']
    );

    assert.ok(!/quantum entanglement explained simply/i.test(cleaned), `Video title leaked: ${cleaned}`);
    assert.ok(!/veritasium/i.test(cleaned), `Channel name leaked: ${cleaned}`);
    assert.ok(!/in this video/i.test(cleaned), `Self-referential phrase leaked: ${cleaned}`);
    assert.ok(!/uploaded video resource/i.test(cleaned), `Upload boilerplate leaked: ${cleaned}`);
    assert.ok(!/youtube\.com/i.test(cleaned), `URL leaked: ${cleaned}`);
    assert.ok(/bell inequalities/i.test(cleaned) && /spin measurements/i.test(cleaned), `Academic concepts lost: ${cleaned}`);

    const preserved = cleanSourceAnnouncements(
      'The U.S. Constitution establishes separation of powers while photosynthesis converts light energy into glucose.',
      ['Biology Video']
    );
    assert.ok(/U\.S\. Constitution/i.test(preserved), `Primary historical doc stripped: ${preserved}`);
    assert.ok(/photosynthesis/i.test(preserved), `Core concept stripped: ${preserved}`);
  });

  // 8. Unit: extractCleanSpokenTranscript & generateReliableStudyFallback avoid headers and video titles
  await runTest('8. Unit: Clean spoken transcript extraction and fallback summary omit video title/creator headers', () => {
    const sampleSpoken = [
      '[00:00] A square matrix with linearly independent columns has a unique inverse.',
      '[00:22] Elementary row operations transform an invertible matrix to reduced row echelon form.'
    ].join('\n');

    const spoken = TranscriptProcessor.extractCleanSpokenTranscript({
      videoId: 'linAlg12345',
      normalizedUrl: 'https://www.youtube.com/watch?v=linAlg12345',
      platform: 'youtube',
      title: 'MIT OpenCourseWare Linear Algebra Lecture 1',
      author: 'Gilbert Strang',
      durationSeconds: 2710,
      durationFormatted: '45:10',
      description: 'Video description',
      keywords: ['linear algebra', 'matrices'],
      chapters: [],
      language: 'en',
      hasCaptions: true,
      hasRealCaptions: true,
      sourceStrategy: 'innertube_captions',
      segments: [],
      groupedSegments: [],
      plainText: 'A square matrix with linearly independent columns has a unique inverse.',
      timestampedText: sampleSpoken,
      richContext: `Video Title: MIT OpenCourseWare Linear Algebra Lecture 1\nEducator / Creator: Gilbert Strang\n\n${sampleSpoken}`,
      wordCount: 22,
      isValidWordCount: true,
      validationStatus: 'valid',
      validationMessage: 'Valid transcript'
    });

    assert.ok(spoken.includes('square matrix'), `Expected spoken content, got: ${spoken}`);
    assert.ok(!/Video Title:/i.test(spoken), `Header leaked in spoken transcript: ${spoken}`);
    assert.ok(!/Gilbert Strang/i.test(spoken), `Creator leaked in spoken transcript: ${spoken}`);

    const fallback = generateReliableStudyFallback(
      'MIT OpenCourseWare Linear Algebra Lecture 1',
      'video',
      spoken,
      'https://www.youtube.com/watch?v=linAlg12345'
    );
    const combinedSummary = `${fallback.summary}\n${fallback.detailedNotes}`;
    assert.ok(/square matrix|row operations/i.test(combinedSummary), `Expected transcript facts in fallback: ${combinedSummary}`);
    assert.ok(!/MIT OpenCourseWare/i.test(combinedSummary), `Video title leaked in fallback summary: ${combinedSummary}`);
    assert.ok(!/Comprehensive study analysis/i.test(combinedSummary), `Boilerplate intro leaked: ${combinedSummary}`);
    assert.ok(!/Uploaded video resource/i.test(combinedSummary), `Upload boilerplate leaked: ${combinedSummary}`);
  });

  // 9. Live API: Quiz analysis & study material processing strip video title/channel names from returned summaries
  await runTest('9. Live API: Quiz analysis & workspace processing keep video titles out of summaries', async () => {
    const mockSpokenTranscript = [
      'Glycolysis occurs in the cytosol and converts a six-carbon glucose molecule into two three-carbon pyruvate molecules.',
      'This anaerobic pathway produces a net gain of two ATP and two NADH before pyruvate enters the mitochondria for oxidative decarboxylation.'
    ].join(' ');

    const analyzeRes = await postJson('/api/analyze-quiz-materials', {
      internetTopic: 'Cellular Respiration',
      internetSources: [
        {
          id: 'vid-test-1',
          name: 'Cellular Respiration Crash Course Full Lecture',
          author: 'Dr Science Channel',
          type: 'video',
          url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          hasRealTranscript: true,
          transcription: mockSpokenTranscript
        }
      ]
    });
    assert.equal(analyzeRes.status, 200);
    const quizSummary = `${analyzeRes.data?.summary || ''}\n${analyzeRes.data?.detailedNotes || ''}`;
    assert.ok(/glycolysis|pyruvate|atp/i.test(quizSummary), `Expected transcript concepts in quiz summary, got: ${quizSummary}`);
    assert.ok(!/Cellular Respiration Crash Course Full Lecture/i.test(quizSummary), `Video title leaked in quiz analysis: ${quizSummary}`);
    assert.ok(!/Dr Science Channel/i.test(quizSummary), `Channel leaked in quiz analysis: ${quizSummary}`);

    const matRes = await postJson('/api/study-materials/process', {
      name: 'Glycolysis Deep Dive Lecture',
      type: 'video',
      contentText: mockSpokenTranscript
    });
    assert.equal(matRes.status, 200);
    const matSummary = String(matRes.data?.material?.summary || '');
    assert.ok(/glycolysis|glucose|pyruvate|atp/i.test(matSummary), `Expected core concepts in material summary, got: ${matSummary}`);
    assert.ok(!/Glycolysis Deep Dive Lecture/i.test(matSummary), `Video title leaked in material summary: ${matSummary}`);
    assert.ok(!/Comprehensive study analysis/i.test(matSummary), `Generic template intro leaked in material summary: ${matSummary}`);
  });

  // 10. Static + Live API: Browser code never queries missing streak tables directly and /api/streaks/* persists
  await runTest('10. Static + Live API: No direct browser streak table queries and /api/streaks/* works cleanly', async () => {
    const trackerCode = fs.readFileSync(path.resolve('src/services/StudyTrackerService.ts'), 'utf8');
    const settingsHubCode = fs.readFileSync(path.resolve('src/components/Dashboard/ProfileSettingsHub.tsx'), 'utf8');
    const supabaseClientCode = fs.readFileSync(path.resolve('src/lib/supabase.ts'), 'utf8');

    for (const table of ['study_daily_logs', 'study_streak_settings', 'study_activity_heartbeats', 'user_streaks']) {
      const pattern = new RegExp(`\\.from\\(\\s*['"]${table}['"]\\s*\\)`);
      assert.ok(!pattern.test(trackerCode), `StudyTrackerService.ts must not query ${table} directly from browser`);
      assert.ok(!pattern.test(settingsHubCode), `ProfileSettingsHub.tsx must not query ${table} directly from browser`);
    }
    assert.ok(/credentials:\s*'omit'/.test(supabaseClientCode), 'src/lib/supabase.ts must omit cookies on cross-origin Supabase requests');
    assert.ok(supabaseClientCode.includes('/sb${parsed.pathname}'), 'src/lib/supabase.ts must route browser REST/Auth traffic through same-origin /sb proxy');

    const vercelConfig = fs.readFileSync(path.resolve('vercel.json'), 'utf8');
    assert.ok(vercelConfig.includes('"/sb/:path*"'), 'vercel.json must rewrite /sb/:path* to Supabase');

    const quizHistorySrc = fs.readFileSync(path.resolve('src/utils/quizHistoryStorage.ts'), 'utf8');
    assert.ok(!quizHistorySrc.includes('quiz_history_v1: safePayload'), 'quizHistoryStorage.ts must not bloat JWT user_metadata with quiz_history_v1');

    const anonKey =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ6dXRybHpleXlzdGJhaXVla2VyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMzOTg1MDMsImV4cCI6MjA5ODk3NDUwM30.usJ97CqSdQOAhYC8nXGvKg42xiKrjsmlJiGSTIYSLF4';
    const proxyRes = await fetch(`${BASE_URL}/sb/rest/v1/profiles?limit=1`, {
      method: 'GET',
      headers: {
        Origin: 'https://studywebai.vercel.app',
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`
      }
    });
    assert.equal(proxyRes.status, 200);
    assert.equal(proxyRes.headers.get('access-control-allow-origin'), 'https://studywebai.vercel.app');

    const testUserId = `cors-test-${Date.now()}`;
    const statusRes = await getJson(`/api/streaks/status?timezone=UTC&userId=${testUserId}`, {
      'x-studyweb-user-id': testUserId
    });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.data?.success, true);
    assert.ok(statusRes.data?.streak?.todayDate);

    const hbRes = await postJson(
      '/api/streaks/heartbeat',
      {
        userId: testUserId,
        durationSeconds: 30,
        activityType: 'workspace',
        subject: 'Physics',
        timezone: 'UTC'
      },
      { 'x-studyweb-user-id': testUserId }
    );
    assert.equal(hbRes.status, 200);
    assert.equal(hbRes.data?.success, true);
    assert.ok((hbRes.data?.streak?.todayCompletedSeconds || 0) >= 30);

    const settingsRes = await postJson(
      '/api/streaks/settings',
      {
        userId: testUserId,
        dailyGoalMinutes: 45,
        timezone: 'UTC'
      },
      { 'x-studyweb-user-id': testUserId }
    );
    assert.equal(settingsRes.status, 200);
    assert.equal(settingsRes.data?.success, true);
    assert.equal(settingsRes.data?.streak?.dailyGoalMinutes, 45);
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
