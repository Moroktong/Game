import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: '/Game/',
  build: {
    target: 'es2020',
    outDir: 'dist',
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.{ts,tsx}'],
    environmentMatchGlobs: [['tests/ui/**', 'happy-dom']],
    reporters: 'default',
  },
});
