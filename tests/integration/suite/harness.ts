/**
 * Minimal describe/it collector for the VS Code extension-host integration
 * suite. No mocha: the suite is bundled by esbuild and executed by VS Code's
 * extension test runner, so we only need sequential async execution, tags and
 * a report of per-test status.
 */

export type TestFn = () => Promise<void> | void;

export interface ItOptions {
  tags?: string[];
}

export interface TestResult {
  suite: string;
  name: string;
  tags: string[];
  status: 'passed' | 'failed' | 'skipped';
  message?: string;
  durationMs: number;
}

export interface RunFilter {
  /** When set, only tests carrying at least one of these tags run. */
  tags?: string[];
}

interface TestCase {
  suite: string;
  name: string;
  tags: string[];
  fn: TestFn;
  skip: boolean;
}

export class TestFailuresError extends Error {
  readonly results: TestResult[];

  constructor(message: string, results: TestResult[]) {
    super(message);
    this.name = 'TestFailuresError';
    this.results = results;
  }
}

const tests: TestCase[] = [];
const suiteStack: string[] = [];

function fullName(test: TestCase): string {
  return test.suite ? `${test.suite} > ${test.name}` : test.name;
}

function addTest(name: string, fn: TestFn, options: ItOptions, skip: boolean): void {
  tests.push({
    suite: suiteStack.join(' > '),
    name,
    tags: options.tags ?? [],
    fn,
    skip,
  });
}

type ItFunction = ((name: string, fn: TestFn, options?: ItOptions) => void) & {
  skip: (name: string, fn?: TestFn, options?: ItOptions) => void;
};

export const it: ItFunction = Object.assign(
  (name: string, fn: TestFn, options: ItOptions = {}): void => {
    addTest(name, fn, options, false);
  },
  {
    skip: (name: string, fn: TestFn = () => undefined, options: ItOptions = {}): void => {
      addTest(name, fn, options, true);
    },
  }
);

/** A test that also runs under `SMOKE_ONLY=1`. */
export function itSmoke(name: string, fn: TestFn): void {
  it(name, fn, { tags: ['smoke'] });
}

export function describe(name: string, fn: () => void): void {
  suiteStack.push(name);
  try {
    fn();
  } finally {
    suiteStack.pop();
  }
}

export function testCount(filter: RunFilter = {}): number {
  return select(filter).length;
}

function select(filter: RunFilter): TestCase[] {
  if (!filter.tags || filter.tags.length === 0) {
    return tests.slice();
  }
  const wanted = filter.tags;
  return tests.filter((test) => test.tags.some((tag) => wanted.includes(tag)));
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? `${error.name}: ${error.message}`;
  }
  return String(error);
}

/**
 * Run every collected (or tag-filtered) test sequentially.
 *
 * Prints `✔/✘ name` per test and throws `TestFailuresError` carrying the full
 * result list when at least one test failed.
 */
export async function run(filter: RunFilter = {}): Promise<TestResult[]> {
  const selected = select(filter);
  const results: TestResult[] = [];

  if (selected.length === 0) {
    throw new Error(`No integration tests matched filter ${JSON.stringify(filter)}`);
  }

  for (const test of selected) {
    const label = fullName(test);
    if (test.skip) {
      console.log(`○ ${label} (skipped)`);
      results.push({
        suite: test.suite,
        name: test.name,
        tags: test.tags,
        status: 'skipped',
        durationMs: 0,
      });
      continue;
    }

    const started = Date.now();
    try {
      await test.fn();
      const durationMs = Date.now() - started;
      console.log(`✔ ${label} (${durationMs}ms)`);
      results.push({
        suite: test.suite,
        name: test.name,
        tags: test.tags,
        status: 'passed',
        durationMs,
      });
    } catch (error) {
      const durationMs = Date.now() - started;
      const message = formatError(error);
      console.log(`✘ ${label} (${durationMs}ms)`);
      console.log(
        message
          .split('\n')
          .map((line) => `    ${line}`)
          .join('\n')
      );
      results.push({
        suite: test.suite,
        name: test.name,
        tags: test.tags,
        status: 'failed',
        message,
        durationMs,
      });
    }
  }

  const passed = results.filter((result) => result.status === 'passed').length;
  const failed = results.filter((result) => result.status === 'failed').length;
  const skipped = results.filter((result) => result.status === 'skipped').length;
  console.log(`[integration] ${passed} passed, ${failed} failed, ${skipped} skipped`);

  if (failed > 0) {
    const failureList = results
      .filter((result) => result.status === 'failed')
      .map((result) => `  - ${result.suite ? `${result.suite} > ` : ''}${result.name}`)
      .join('\n');
    throw new TestFailuresError(
      `${failed} integration test(s) failed:\n${failureList}`,
      results
    );
  }

  return results;
}
