require('dotenv').config();
const bcrypt = require('bcrypt');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

const SALT_ROUNDS = 10;
const DEFAULT_PASSWORD = process.env.SEED_DEFAULT_PASSWORD || 'AeroMro@2026';

const DEMO_USERS = [
  {
    name: 'AeroMRO Admin',
    email: 'admin@aeromro.com',
    role: 'ADMIN'
  },
  {
    name: 'Fleet Manager',
    email: 'manager@aeromro.com',
    role: 'MANAGER'
  },
  {
    name: 'Rajesh Kumar',
    email: 'tech1@aeromro.com',
    role: 'TECHNICIAN'
  },
  {
    name: 'Arjun Mehta',
    email: 'tech2@aeromro.com',
    role: 'TECHNICIAN'
  },
  {
    name: 'Vikram QA Officer',
    email: 'qa@aeromro.com',
    role: 'QA_OFFICER'
  }
];

async function main() {
  console.log('Seeding api-gateway (auth_db) demo users...');

  const passwordHash = await bcrypt.hash(DEFAULT_PASSWORD, SALT_ROUNDS);

  for (const account of DEMO_USERS) {
    const user = await prisma.user.upsert({
      where: { email: account.email },
      update: {
        name: account.name,
        role: account.role
      },
      create: {
        name: account.name,
        email: account.email,
        passwordHash,
        role: account.role
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true
      }
    });

    console.log(`  [${user.role}] ${user.email} (${user.name})`);
  }

  console.log(`\nDone! Seeded ${DEMO_USERS.length} users successfully.`);
  console.log('Default password used from SEED_DEFAULT_PASSWORD env (or fallback).');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
