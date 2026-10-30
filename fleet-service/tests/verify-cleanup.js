require('dotenv').config();

const { PrismaClient } = require('@prisma/client');

const testDatabaseUrl = new URL(process.env.DATABASE_URL);
testDatabaseUrl.pathname = '/fleet_test_db';

const db = new PrismaClient({
  datasources: {
    db: {
      url: testDatabaseUrl.toString()
    }
  }
});

async function main() {
  const aircraft = await db.$queryRaw`
    SELECT COUNT(*)::int AS count
    FROM aircraft
    WHERE tail_number LIKE 'D21-%'
  `;

  const triggers = await db.$queryRaw`
    SELECT COUNT(*)::int AS count
    FROM pg_trigger
    WHERE tgname = 'day21_reject_metrics'
  `;

  console.log('Remaining Day 21 aircraft:', aircraft[0].count);
  console.log('Remaining temporary triggers:', triggers[0].count);
}

main()
  .catch(console.error)
  .finally(() => db.$disconnect());