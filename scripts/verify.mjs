#!/usr/bin/env node
/**
 * Single entry point for the whole gate chain.
 * Runs every step as a child process started from the repository root and
 * exits 0 only when all of them pass. Fails fast on the first failing step.
 * The script itself writes no files; only the child commands have side effects.
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const MAX_BUFFER = 64 * 1024 * 1024;
const OUTPUT_TAIL_LINES = 60;

const ANSI_PATTERN = /\u001b\[[0-9;]*m/g;
const STATE_HASH_PATTERN = /^stateHash:[ \t]+([0-9a-f]{8})$/;

const STEPS = [
  { label: 'typecheck', args: ['run', 'typecheck'], expectedHash: null },
  { label: 'test', args: ['test'], expectedHash: null },
  { label: 'build', args: ['run', 'build'], expectedHash: null },
  {
    label: 'sim prototype-market',
    args: ['run', 'sim', '--', '--seed', '42', '--ticks', '10000', '--scenario', 'prototype-market'],
    expectedHash: 'e330a76c',
  },
  {
    label: 'sim stage2',
    args: ['run', 'sim', '--', '--seed', '42', '--ticks', '0', '--scenario', 'stage2'],
    expectedHash: '7f18f2ed',
  },
];

function stripAnsi(text) {
  return text.replace(ANSI_PATTERN, '');
}

/** Final `stateHash: <8 hex>` value from the CLI output, or null when absent. */
function findStateHash(output) {
  const lines = stripAnsi(output).split(/\r?\n/);
  let found = null;
  for (const line of lines) {
    const match = STATE_HASH_PATTERN.exec(line.trim());
    if (match !== null) found = match[1];
  }
  return found;
}

function formatDuration(durationMs) {
  return `${(durationMs / 1000).toFixed(1)}s`;
}

function tailLines(text, limit) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
    lines.pop();
  }
  if (lines.length <= limit) return lines.join('\n');
  return ['... (output truncated)', ...lines.slice(lines.length - limit)].join('\n');
}

function runStep(step, index, total) {
  process.stdout.write(`[${index + 1}/${total}] ${step.label} ... `);

  const startedAt = process.hrtime.bigint();
  const result = spawnSync(NPM, step.args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
    windowsHide: true,
  });
  const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;

  const stdout = typeof result.stdout === 'string' ? result.stdout : '';
  const stderr = typeof result.stderr === 'string' ? result.stderr : '';
  const output = `${stdout}\n${stderr}`;

  if (result.error) {
    process.stdout.write('FAILED\n');
    return {
      ok: false,
      label: step.label,
      problem: `could not start "${NPM}": ${result.error.message}`,
      output: '',
      durationMs,
    };
  }

  if (result.status !== 0) {
    process.stdout.write('FAILED\n');
    const reason =
      result.status === null
        ? `terminated by signal ${result.signal === null ? 'unknown' : result.signal}`
        : `exit code ${result.status}`;
    return {
      ok: false,
      label: step.label,
      problem: `"npm ${step.args.join(' ')}" failed with ${reason}`,
      output,
      durationMs,
    };
  }

  let hash = null;
  if (step.expectedHash !== null) {
    hash = findStateHash(output);
    if (hash === null) {
      process.stdout.write('FAILED\n');
      return {
        ok: false,
        label: step.label,
        problem: `expected ${step.expectedHash}, actual: <none> (no "stateHash: <8 hex digits>" line in the output)`,
        output,
        durationMs,
      };
    }
    if (hash !== step.expectedHash) {
      process.stdout.write('FAILED\n');
      return {
        ok: false,
        label: step.label,
        problem: `expected ${step.expectedHash}, actual: ${hash}`,
        output,
        durationMs,
      };
    }
  }

  process.stdout.write(`ok (${formatDuration(durationMs)})\n`);
  return {
    ok: true,
    label: step.label,
    hash,
    expectedHash: step.expectedHash,
    durationMs,
  };
}

function reportFailure(outcome, index, total) {
  process.stderr.write(`\nverify: step [${index + 1}/${total}] ${outcome.label} FAILED\n`);
  process.stderr.write(`verify: reason: ${outcome.problem}\n`);
  if (outcome.output.trim() !== '') {
    process.stderr.write(
      `--- output (last ${OUTPUT_TAIL_LINES} lines) ---\n` +
        `${tailLines(outcome.output, OUTPUT_TAIL_LINES)}\n` +
        '--- end of output ---\n',
    );
  }
}

function printSummary(results) {
  const rows = results.map((item, index) => ({
    step: `[${index + 1}/${results.length}] ${item.label}`,
    result: 'ok',
    duration: formatDuration(item.durationMs),
    hash: item.hash === null ? '-' : item.hash,
  }));

  const stepWidth = Math.max('step'.length, ...rows.map((row) => row.step.length));
  const resultWidth = Math.max('result'.length, ...rows.map((row) => row.result.length));
  const durationWidth = Math.max('duration'.length, ...rows.map((row) => row.duration.length));

  const lines = [];
  lines.push('');
  lines.push(
    `${'step'.padEnd(stepWidth)}  ${'result'.padEnd(resultWidth)}  ` +
      `${'duration'.padEnd(durationWidth)}  stateHash`,
  );
  for (const row of rows) {
    lines.push(
      `${row.step.padEnd(stepWidth)}  ${row.result.padEnd(resultWidth)}  ` +
        `${row.duration.padEnd(durationWidth)}  ${row.hash}`,
    );
  }
  const hashes = rows
    .filter((row) => row.hash !== '-')
    .map((row) => row.hash)
    .join(', ');
  lines.push('');
  lines.push(`verify: OK, all ${results.length} steps passed (stateHash: ${hashes})`);
  process.stdout.write(`${lines.join('\n')}\n`);
}

function main() {
  const total = STEPS.length;
  const completed = [];

  for (let index = 0; index < total; index += 1) {
    const outcome = runStep(STEPS[index], index, total);
    if (!outcome.ok) {
      reportFailure(outcome, index, total);
      return 1;
    }
    completed.push(outcome);
  }

  printSummary(completed);
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  const detail = error instanceof Error ? error.message : String(error);
  process.stderr.write(`verify: unexpected error: ${detail}\n`);
  if (error instanceof Error && typeof error.stack === 'string') {
    process.stderr.write(`${error.stack}\n`);
  }
  process.exitCode = 1;
}
