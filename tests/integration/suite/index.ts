import * as fs from 'node:fs';
import * as path from 'node:path';
import { run as runCollected, TestFailuresError, type TestResult } from './harness';
import './smoke.test';
import './feature.test';
import './matrix.test';

interface ReportEntry {
  name: string;
  suite: string;
  tags: string[];
  status: TestResult['status'];
  message?: string;
  durationMs: number;
}

interface Report {
  generatedAt: string;
  smokeOnly: boolean;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  error: string | null;
  tests: ReportEntry[];
}

function reportPath(): string {
  return (
    process.env.LAZYVIM_FLASH_REPORT ??
    path.resolve(__dirname, '..', 'tests', 'integration', 'artifacts', 'report.json')
  );
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? `${error.name}: ${error.message}`;
  }
  return String(error);
}

function writeReport(results: TestResult[], error: string | null): void {
  const entries: ReportEntry[] = results.map((result) => {
    const entry: ReportEntry = {
      name: result.suite ? `${result.suite} > ${result.name}` : result.name,
      suite: result.suite,
      tags: result.tags,
      status: result.status,
      durationMs: result.durationMs,
    };
    if (result.message) {
      entry.message = result.message;
    }
    return entry;
  });

  const report: Report = {
    generatedAt: new Date().toISOString(),
    smokeOnly: process.env.SMOKE_ONLY === '1',
    total: entries.length,
    passed: entries.filter((entry) => entry.status === 'passed').length,
    failed: entries.filter((entry) => entry.status === 'failed').length,
    skipped: entries.filter((entry) => entry.status === 'skipped').length,
    error,
    tests: entries,
  };

  const file = reportPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(
    `[integration] report: ${file} (${report.passed} passed, ${report.failed} failed, ${report.skipped} skipped)`
  );
}

/**
 * Entry point called by VS Code's extension test runner.
 */
export async function run(): Promise<void> {
  const smokeOnly = process.env.SMOKE_ONLY === '1';
  console.log(`[integration] suite mode: ${smokeOnly ? 'smoke only' : 'full'}`);

  try {
    const results = await runCollected(smokeOnly ? { tags: ['smoke'] } : {});
    writeReport(results, null);
  } catch (error) {
    if (error instanceof TestFailuresError) {
      writeReport(error.results, error.message);
    } else {
      writeReport([], describeError(error));
    }
    throw error;
  }
}
