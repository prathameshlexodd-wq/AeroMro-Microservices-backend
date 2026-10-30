require('dotenv').config();

const { spawnSync } = require('node:child_process');

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is missing from .env');
  process.exit(1);
}

try {
  const testDatabaseUrl = new URL(process.env.DATABASE_URL);

  // Always target the dedicated test database.
  testDatabaseUrl.pathname = '/fleet_test_db';

  if (testDatabaseUrl.pathname !== '/fleet_test_db') {
    throw new Error('Unsafe database target. Expected fleet_test_db.');
  }

  console.log('Preparing isolated database: fleet_test_db');
  console.log('Applying existing Prisma migrations...');

  const result = spawnSync(
    'npx.cmd',
    ['prisma', 'migrate', 'deploy'],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        DATABASE_URL: testDatabaseUrl.toString()
      },
      shell: true
    }
  );

  if (result.error) {
    throw result.error;
  }

  process.exitCode = result.status ?? 1;

} catch (error) {
  console.error('Test database preparation failed:', error.message);
  process.exitCode = 1;
}