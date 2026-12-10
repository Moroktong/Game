import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const CORE_DIR = resolve('src/core');

/** API, которых в ядре быть не должно: зависимости от окружения. */
const FORBIDDEN: Array<{ label: string; pattern: RegExp }> = [
  { label: 'Date.now', pattern: /\bDate\s*\.\s*now\b/ },
  { label: 'new Date', pattern: /\bnew\s+Date\b/ },
  { label: 'Math.random', pattern: /\bMath\s*\.\s*random\b/ },
  { label: 'performance', pattern: /\bperformance\s*\./ },
  { label: 'window', pattern: /\bwindow\b/ },
  { label: 'document', pattern: /\bdocument\b/ },
  { label: 'localStorage', pattern: /\blocalStorage\b/ },
  { label: 'fetch', pattern: /\bfetch\s*\(/ },
  { label: 'setTimeout', pattern: /\bsetTimeout\b/ },
  { label: 'setInterval', pattern: /\bsetInterval\b/ },
  { label: 'node:fs', pattern: /from\s+['"]node:fs/ },
  { label: 'node:process', pattern: /\bprocess\s*\./ },
  { label: 'import из prototype', pattern: /from\s+['"][^'"]*prototype/ },
  { label: 'require prototype', pattern: /require\s*\(\s*['"][^'"]*prototype/ },
];

function collectSourceFiles(dir: string): string[] {
  const result: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      result.push(...collectSourceFiles(fullPath));
      continue;
    }
    if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      result.push(fullPath);
    }
  }
  return result;
}

describe('чистота src/core', () => {
  it('в src/core нет запрещённых API', () => {
    const files = collectSourceFiles(CORE_DIR);
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const rule of FORBIDDEN) {
        if (rule.pattern.test(source)) {
          violations.push(`${file}: ${rule.label}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

describe('деньги только в книге', () => {
  it('баланс книги меняется только внутри src/core/ledger.ts', () => {
    const ledgerFile = join(resolve('src'), 'core', 'ledger.ts');
    const offenders = collectSourceFiles(resolve('src')).filter((file) => {
      if (file === ledgerFile) return false;
      return /balances\s*\.\s*set\s*\(/.test(readFileSync(file, 'utf8'));
    });

    expect(offenders).toEqual([]);
  });
});
