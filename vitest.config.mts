import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Route tests share one SQLite database, created fresh by the global setup.
    globalSetup: ['tests/setup/db.ts'],
    fileParallelism: false,
    env: {
      // Relative to prisma/schema.prisma; ignored by git (see .gitignore).
      DATABASE_URL: 'file:./test.db',
    },
  },
});
