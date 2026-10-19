import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { format } from 'prettier';

interface Assertion {
  status: string;
}
interface Suite {
  name: string;
  assertionResults: Assertion[];
}
const unit = JSON.parse(await readFile('test-results/unit-results.json', 'utf8')) as {
  testResults: Suite[];
  numTotalTests: number;
  numPassedTests: number;
  numFailedTests: number;
};
const e2e = JSON.parse(await readFile('test-results/e2e-results.json', 'utf8')) as {
  stats: {
    expected: number;
    unexpected: number;
    skipped: number;
    flaky: number;
    duration: number;
    startTime: string;
  };
};
const suites = unit.testResults.map((s) => ({
  suite: s.name.replace(/.*[\\/]tests[\\/]/, 'tests/').replaceAll('\\', '/'),
  total: s.assertionResults.length,
  passed: s.assertionResults.filter((a) => a.status === 'passed').length,
  failed: s.assertionResults.filter((a) => a.status === 'failed').length,
}));
const summary = {
  generatedAt: new Date().toISOString(),
  unitAndIntegration: {
    total: unit.numTotalTests,
    passed: unit.numPassedTests,
    failed: unit.numFailedTests,
    suites,
  },
  browser: {
    executed: e2e.stats.expected + e2e.stats.unexpected,
    passed: e2e.stats.expected,
    failed: e2e.stats.unexpected,
    skipped: e2e.stats.skipped,
    flaky: e2e.stats.flaky,
    durationMs: e2e.stats.duration,
    startedAt: e2e.stats.startTime,
    engine: 'Playwright bundled Chromium, actual unpacked MV3 extension',
  },
  note: 'Local controlled demo integration only. ChatGPT probe is separately recorded; not a passed provider test.',
};
await mkdir('docs/results', { recursive: true });
await writeFile(
  'docs/results/tests.json',
  await format(JSON.stringify(summary), { parser: 'json' }),
);
console.log(JSON.stringify(summary, null, 2));
if (
  summary.unitAndIntegration.failed ||
  summary.browser.failed ||
  summary.browser.skipped ||
  summary.browser.flaky
)
  process.exitCode = 1;
