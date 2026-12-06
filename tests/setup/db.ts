// Creates an empty test database from prisma/schema.prisma before the suite runs.
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TEST_DB = fileURLToPath(new URL('../../prisma/test.db', import.meta.url));

export default function setup() {
  rmSync(TEST_DB, { force: true });
  rmSync(`${TEST_DB}-journal`, { force: true });
  execFileSync('npx', ['prisma', 'db', 'push', '--skip-generate'], {
    env: { ...process.env, DATABASE_URL: 'file:./test.db' },
    stdio: 'pipe',
    // npx is a .cmd script on Windows, which only runs through a shell
    shell: process.platform === 'win32',
  });
}
