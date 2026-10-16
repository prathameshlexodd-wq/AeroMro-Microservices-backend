const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Starting database seeding in workorder_db...');

  // 1. Clean existing records (optional during local dev)
  await prisma.workOrderTask.deleteMany({});
  await prisma.workOrder.deleteMany({});
  await prisma.user.deleteMany({});

  // 2. Seed Users with Fixed UUIDs for predictable testing
  const admin = await prisma.user.create({
    data: {
      id: '11111111-1111-1111-1111-000000000001',
      email: 'admin@aeromro.com',
      fullName: 'System Admin',
      role: 'ADMIN'
    }
  });

  const manager = await prisma.user.create({
    data: {
      id: '11111111-1111-1111-1111-000000000002',
      email: 'manager@aeromro.com',
      fullName: 'Rajesh Sharma (Maintenance Manager)',
      role: 'MANAGER'
    }
  });

  const tech1 = await prisma.user.create({
    data: {
      id: '11111111-1111-1111-1111-000000000003',
      email: 'tech1@aeromro.com',
      fullName: 'Amit Verma (Avionics Tech)',
      role: 'TECHNICIAN'
    }
  });

  const tech2 = await prisma.user.create({
    data: {
      id: '11111111-1111-1111-1111-000000000004',
      email: 'tech2@aeromro.com',
      fullName: 'Suresh Kumar (Mechanical Tech)',
      role: 'TECHNICIAN'
    }
  });

  const qaOfficer = await prisma.user.create({
    data: {
      id: '11111111-1111-1111-1111-000000000005',
      email: 'qa@aeromro.com',
      fullName: 'Vikram Malhotra (Lead QA Inspector)',
      role: 'QA_OFFICER'
    }
  });

  console.log('✅ Seeded 5 Users successfully (Admin, Manager, 2 Technicians, QA Officer)');

  // 3. Seed an Initial Sample Work Order
  const sampleWo = await prisma.workOrder.create({
    data: {
      woNumber: 'WO-2026-0001',
      aircraftTail: 'VT-IND',
      category: 'INSPECTION',
      title: 'Pre-flight Transit Inspection',
      description: 'Routine 48-hour turn-around check before departure.',
      priority: 'HIGH',
      status: 'ASSIGNED',
      assignedToId: tech1.id,
      tasks: {
        create: [
          { sequence: 1, taskDescription: 'Visual inspection of engine cowlings and fan blades' },
          { sequence: 2, taskDescription: 'Inspect landing gear assembly, tires, and brake wear indicators' },
          { sequence: 3, taskDescription: 'Check hydraulic lines for pressure drops and fluid leaks' },
          { sequence: 4, taskDescription: 'Verify pitot tubes and static ports are clear and undamaged' }
        ]
      }
    }
  });

  console.log(`✅ Seeded Sample Work Order: ${sampleWo.woNumber} with 4 checklist tasks.`);
}

main()
  .catch((e) => {
    console.error('❌ Seeding error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });