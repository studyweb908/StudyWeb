// Concurrency & Student Load Stress Benchmark
process.env.VERCEL = '1';
process.env.DISABLE_HMR = 'true';
process.env.NODE_ENV = 'production';

import http from 'http';
import { performance } from 'perf_hooks';
import { createExpressApp } from '../../../server';

interface BenchmarkResult {
  concurrency: number;
  totalRequests: number;
  successful: number;
  failed: number;
  durationMs: number;
  rps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  avgLatencyMs: number;
}

async function runBenchmarkForConcurrency(
  port: number,
  path: string,
  method: string,
  body: any,
  concurrency: number,
  totalRequests: number
): Promise<BenchmarkResult> {
  const latencies: number[] = [];
  let successful = 0;
  let failed = 0;
  let requestIndex = 0;

  const payload = body ? JSON.stringify(body) : null;
  const startTime = performance.now();

  const worker = async (workerId: number) => {
    const studentIp = `192.168.${Math.floor(workerId / 254)}.${(workerId % 254) + 1}`;
    while (true) {
      const idx = requestIndex++;
      if (idx >= totalRequests) break;

      const reqStart = performance.now();
      try {
        await new Promise<void>((resolve, reject) => {
          const req = http.request(
            {
              hostname: '127.0.0.1',
              port,
              path,
              method,
              headers: {
                'Content-Type': 'application/json',
                'X-Forwarded-For': studentIp,
                ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {})
              },
              timeout: 10000
            },
            (res) => {
              res.on('data', () => {});
              res.on('end', () => {
                const duration = performance.now() - reqStart;
                latencies.push(duration);
                if (res.statusCode && res.statusCode >= 200 && res.statusCode < 400) {
                  successful++;
                } else {
                  failed++;
                }
                resolve();
              });
            }
          );

          req.on('error', () => {
            failed++;
            resolve();
          });

          if (payload) {
            req.write(payload);
          }
          req.end();
        });
      } catch {
        failed++;
      }
    }
  };

  const workers = Array.from({ length: concurrency }, (_, i) => worker(i));
  await Promise.all(workers);

  const durationMs = performance.now() - startTime;
  latencies.sort((a, b) => a - b);

  const p50Ms = latencies[Math.floor(latencies.length * 0.5)] || 0;
  const p95Ms = latencies[Math.floor(latencies.length * 0.95)] || 0;
  const p99Ms = latencies[Math.floor(latencies.length * 0.99)] || 0;
  const avgLatencyMs = latencies.reduce((a, b) => a + b, 0) / (latencies.length || 1);
  const rps = (totalRequests / durationMs) * 1000;

  return {
    concurrency,
    totalRequests,
    successful,
    failed,
    durationMs,
    rps,
    p50Ms,
    p95Ms,
    p99Ms,
    avgLatencyMs
  };
}

async function main() {
  console.log('================================================================');
  console.log('STUDYWEB CONCURRENCY & STUDENT CAPACITY STRESS BENCHMARK');
  console.log('================================================================');

  const app = await createExpressApp();
  const TEST_PORT = 4129;

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(TEST_PORT, '127.0.0.1', resolve));

  const memInitial = process.memoryUsage();
  console.log(`Server started on http://127.0.0.1:${TEST_PORT}`);
  console.log(`Initial RSS: ${(memInitial.rss / 1024 / 1024).toFixed(1)} MB | Heap: ${(memInitial.heapUsed / 1024 / 1024).toFixed(1)} MB\n`);

  const concurrencyLevels = [25, 50, 100, 200, 400];
  const allResults: BenchmarkResult[] = [];

  for (const c of concurrencyLevels) {
    const total = c * 10; // 250, 500, 1000, 2000, 4000 total requests
    process.stdout.write(`Benchmarking concurrency = ${c} (${total} requests)... `);
    const result = await runBenchmarkForConcurrency(
      TEST_PORT,
      '/api/workspaces/files/rename',
      'POST',
      { fileId: 'test-file-123', newName: 'Calculus Study Note Revision' },
      c,
      total
    );
    allResults.push(result);
    console.log(`Done!`);
    console.log(`  -> Throughput: ${result.rps.toFixed(1)} req/s`);
    console.log(`  -> Latency: P50 = ${result.p50Ms.toFixed(1)}ms | P95 = ${result.p95Ms.toFixed(1)}ms | P99 = ${result.p99Ms.toFixed(1)}ms`);
    console.log(`  -> Success Rate: ${((result.successful / result.totalRequests) * 100).toFixed(1)}% (${result.successful}/${result.totalRequests})\n`);
  }

  // Memory after tests
  const memFinal = process.memoryUsage();
  console.log('================================================================');
  console.log('RESOURCE CONSUMPTION SUMMARY');
  console.log('================================================================');
  console.log(`Final RSS: ${(memFinal.rss / 1024 / 1024).toFixed(1)} MB (Delta: ${((memFinal.rss - memInitial.rss) / 1024 / 1024).toFixed(1)} MB)`);
  console.log(`Heap Used: ${(memFinal.heapUsed / 1024 / 1024).toFixed(1)} MB`);
  console.log(`Peak Throughput Recorded: ${Math.max(...allResults.map((r) => r.rps)).toFixed(0)} requests/second\n`);

  server.close();
  process.exit(0);
}

main().catch((err) => {
  console.error('Benchmark error:', err);
  process.exit(1);
});
