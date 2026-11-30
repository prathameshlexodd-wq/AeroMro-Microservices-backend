const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  console.log(' Cleaning existing workorder_db records...');

  // 1. Delete old tasks & work orders
  await prisma.workOrderTask.deleteMany({});
  await prisma.workOrder.deleteMany({});

  console.log(' Seeding fresh Day 25 Aviation Work Orders...');

  // 2. Fresh Work Order 1: Pre-Flight Line Inspection for VT-IND-101
  const wo1 = await prisma.workOrder.create({
    data: {
      woNumber: 'WO-2026-0001',
      aircraftTail: 'VT-IND-101',
      category: 'INSPECTION',
      title: 'Pre-flight Transit Inspection',
      description: 'Routine 48-hour turn-around check before scheduled departure.',
      priority: 'HIGH',
      status: 'ASSIGNED',
      assignedToId: '11111111-1111-1111-1111-000000000003',
      assignedToName: 'Amit Verma (Avionics Tech)',
      createdById: '11111111-1111-1111-1111-000000000002',
      createdByName: 'Rajesh Sharma (Maintenance Manager)',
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

  // 3. Fresh Work Order 2: Scheduled A-Check for IAF-CB-8001
  const wo2 = await prisma.workOrder.create({
    data: {
      woNumber: 'WO-2026-0002',
      aircraftTail: 'IAF-CB-8001',
      category: 'PREVENTIVE',
      title: 'A-Check Periodic Inspection (500 Flight Hours)',
      description: 'Comprehensive filter replacement and avionics diagnostic check.',
      priority: 'CRITICAL',
      status: 'ASSIGNED',
      assignedToId: '11111111-1111-1111-1111-000000000004',
      assignedToName: 'Suresh Kumar (Mechanical Tech)',
      createdById: '11111111-1111-1111-1111-000000000002',
      createdByName: 'Rajesh Sharma (Maintenance Manager)',
      tasks: {
        create: [
          { sequence: 1, taskDescription: 'Perform full engine oil filter cut and debris inspection' },
          { sequence: 2, taskDescription: 'Conduct flight control surface actuator operational checks' },
          { sequence: 3, taskDescription: 'Calibrate weather radar and VHF radio transceiver equipment' },
          { sequence: 4, taskDescription: 'Inspect cabin emergency exit lights and oxygen pressure cylinders' },
          { sequence: 5, taskDescription: 'Check auxiliary power unit (APU) fuel valve for leakage' }
        ]
      }
    }
  });

  console.log(` Seeded ${wo1.woNumber} with 4 checklist tasks.`);
  console.log(` Seeded ${wo2.woNumber} with 5 checklist tasks.`);
  console.log(' workorder_db is fresh, clean, and ready for Day 26!');
}

main()
  .catch((e) => {
    console.error(' Seeding error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });