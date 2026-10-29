/**
 * ============================================================================
 * AeroMRO Fleet Service - Database Seed Script (Day 16 Dev 2 Deliverable)
 * ============================================================================
 * Covers all 8 Aviation Check Types defined in schema.prisma:
 * 1. LINE                   (24 Hours - Pre-Flight / Ramp Walkaround)
 * 2. LINE_CHECK             (48 Hours - Daily Routine / Overnight Check)
 * 3. A_CHECK                (500 FH   - Systems, Filters, Lubrication)
 * 4. B_CHECK                (1,500 FH - Intermediate Component Checks)
 * 5. C_CHECK                (4,000 FH - Heavy Structural & Corrosion)
 * 6. D_CHECK                (25,000 FH- Complete Airframe Overhaul)
 * 7. ENGINE_INSPECTION      (2,500 FH - Borescope & Hot-Section Turbine Check)
 * 8. COMPONENT_REPLACEMENT  (10,000 FH- Landing Gear & APU Life-Limited Parts)
 * ============================================================================
 */

const { PrismaClient, Prisma } = require('@prisma/client');
const prisma = new PrismaClient();

// Standard Aviation Maintenance Intervals (DGCA / FAA / EASA MRO Standards)
const AVIATION_CHECK_TEMPLATES = {
  LINE: {
    checkType: 'LINE',
    intervalHours: 24.0,
    calendarDays: 1,
    estimatedDowntimeHours: 2,
    description: 'Line/Transit Check: Pre-flight exterior walkaround, tire condition, safety pins, fluid levels, and logbook sign-off.'
  },
  LINE_CHECK: {
    checkType: 'LINE_CHECK',
    intervalHours: 48.0,
    calendarDays: 2,
    estimatedDowntimeHours: 4,
    description: 'Standard 48-Hour Aviation Line Check: Overnight system test, emergency lighting, tire pressure, and oil top-up.'
  },
  A_CHECK: {
    checkType: 'A_CHECK',
    intervalHours: 500.0,
    cyclesInterval: 250,
    calendarDays: 60,
    estimatedDowntimeHours: 18,
    description: 'A-Check (500 Flight Hours): Hydraulic fluid filters, lubrication of flight control hinges, avionics diagnostics.'
  },
  B_CHECK: {
    checkType: 'B_CHECK',
    intervalHours: 1500.0,
    cyclesInterval: 750,
    calendarDays: 180,
    estimatedDowntimeHours: 36,
    description: 'B-Check (1,500 Flight Hours): Intermediate systems inspection, internal wing harness wiring, oxygen bottle pressure.'
  },
  C_CHECK: {
    checkType: 'C_CHECK',
    intervalHours: 4000.0,
    cyclesInterval: 2000,
    calendarDays: 730,
    estimatedDowntimeHours: 168,
    description: 'C-Check (4,000 Flight Hours / 2 Years): Heavy structural inspection, corrosion detection, full flight control calibration.'
  },
  D_CHECK: {
    checkType: 'D_CHECK',
    intervalHours: 25000.0,
    cyclesInterval: 12500,
    calendarDays: 2190,
    estimatedDowntimeHours: 720,
    description: 'D-Check (25,000 Flight Hours / 6 Years): Complete airframe strip-down, structural X-ray, paint removal, full overhaul.'
  },
  ENGINE_INSPECTION: {
    checkType: 'ENGINE_INSPECTION',
    intervalHours: 2500.0,
    cyclesInterval: 1500,
    calendarDays: 365,
    estimatedDowntimeHours: 24,
    description: 'Engine Inspection (2,500 Flight Hours): Internal borescope inspection of compressor blades, turbine discs, fuel nozzles.'
  },
  COMPONENT_REPLACEMENT: {
    checkType: 'COMPONENT_REPLACEMENT',
    intervalHours: 10000.0,
    cyclesInterval: 5000,
    calendarDays: 1460,
    estimatedDowntimeHours: 72,
    description: 'Component Replacement: Time/cycle-limited parts overhaul (APU turbine, landing gear actuators, main wheel assemblies).'
  }
};

// Fallback fleet data agar database empty ho
const DEFAULT_FLEET = [
  {
    tailNumber: 'VT-IND-101',
    model: 'Airbus A320neo',
    manufacturer: 'Airbus',
    serialNumber: 'MSN-9421',
    baseAirport: 'DEL',
    engineType: 'CFM LEAP-1A',
    yearManufactured: 2021,
    totalFlightHours: 120.5,
    totalCycles: 74,
    status: 'ACTIVE',
    healthScore: 100
  },
  {
    tailNumber: 'VT-D12-355',
    model: 'Boeing 737-800',
    manufacturer: 'Boeing',
    serialNumber: 'MSN-35221',
    baseAirport: 'BOM',
    engineType: 'CFM56-7B',
    yearManufactured: 2019,
    totalFlightHours: 250.5,
    totalCycles: 140,
    status: 'ACTIVE',
    healthScore: 100
  },
  {
    tailNumber: 'IAF-CB-8001',
    model: 'C-17 Globemaster III',
    manufacturer: 'Boeing Defense',
    serialNumber: 'F-254',
    baseAirport: 'HND',
    engineType: 'Pratt & Whitney F117-PW-100',
    yearManufactured: 2013,
    totalFlightHours: 3420.5,
    totalCycles: 1850,
    status: 'ACTIVE',
    healthScore: 100
  },
  {
    tailNumber: 'IAF-LA-5018',
    model: 'HAL Tejas Mk1A',
    manufacturer: 'HAL',
    serialNumber: 'LSP-5018',
    baseAirport: 'SUL',
    engineType: 'GE F404-GE-IN20',
    yearManufactured: 2023,
    totalFlightHours: 185.0,
    totalCycles: 110,
    status: 'ACTIVE',
    healthScore: 100
  },
  {
    tailNumber: 'IAF-SB-055',
    model: 'Sukhoi Su-30MKI',
    manufacturer: 'HAL / Sukhoi',
    serialNumber: 'SB-055',
    baseAirport: 'PUN',
    engineType: 'Lyulka AL-31FP',
    yearManufactured: 2017,
    totalFlightHours: 1280.0,
    totalCycles: 820,
    status: 'ACTIVE',
    healthScore: 100
  }
];

async function seed() {
  console.log('✈️  [AeroMRO Fleet Service] Seeding All 8 Standard Aviation Check Types...');

  // 1. Fetch or create baseline aircraft
  let aircraftList = await prisma.aircraft.findMany();

  if (aircraftList.length === 0) {
    console.log('📦 No aircraft found. Creating baseline aircraft fleet...');
    for (const plane of DEFAULT_FLEET) {
      await prisma.aircraft.create({
        data: {
          tailNumber: plane.tailNumber,
          model: plane.model,
          manufacturer: plane.manufacturer,
          serialNumber: plane.serialNumber,
          baseAirport: plane.baseAirport,
          engineType: plane.engineType,
          yearManufactured: plane.yearManufactured,
          totalFlightHours: new Prisma.Decimal(plane.totalFlightHours),
          totalCycles: plane.totalCycles,
          status: plane.status,
          healthScore: plane.healthScore
        }
      });
    }
    aircraftList = await prisma.aircraft.findMany();
    console.log(`✅ Seeded ${aircraftList.length} baseline aircraft.`);
  } else {
    console.log(`ℹ️  Found ${aircraftList.length} aircraft in database.`);
  }

  // 2. Clear previous maintenance checks to ensure idempotency
  const deleted = await prisma.maintenanceCheck.deleteMany();
  console.log(`🧹 Cleaned up ${deleted.count} old maintenance checks.`);

  const now = new Date();
  let totalSeeded = 0;

  // 3. Populate all 8 check types for each aircraft
  for (const plane of aircraftList) {
    const currentHours = Number(plane.totalFlightHours || 0);
    const currentCycles = plane.totalCycles || 0;

    console.log(`\n📋 Generating complete check schedules for: ${plane.tailNumber} (${plane.model})`);

    const checksToInsert = [];

    // --- 1. LINE (24 Hours Calendar Check) ---
    const lineDueDate = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    checksToInsert.push({
      aircraftId: plane.id,
      checkType: 'LINE',
      intervalHours: new Prisma.Decimal(AVIATION_CHECK_TEMPLATES.LINE.intervalHours),
      dueAtHours: new Prisma.Decimal(currentHours + 24.0),
      dueAtDate: lineDueDate,
      dueDate: lineDueDate,
      status: 'SCHEDULED',
      estimatedDowntimeHours: AVIATION_CHECK_TEMPLATES.LINE.estimatedDowntimeHours,
      notes: AVIATION_CHECK_TEMPLATES.LINE.description
    });

    // --- 2. LINE_CHECK (48 Hours Routine Overnight Check) ---
    const lineCheckDueDate = new Date(now.getTime() + 48 * 60 * 60 * 1000);
    checksToInsert.push({
      aircraftId: plane.id,
      checkType: 'LINE_CHECK',
      intervalHours: new Prisma.Decimal(AVIATION_CHECK_TEMPLATES.LINE_CHECK.intervalHours),
      dueAtHours: new Prisma.Decimal(currentHours + 48.0),
      dueAtDate: lineCheckDueDate,
      dueDate: lineCheckDueDate,
      status: 'SCHEDULED',
      estimatedDowntimeHours: AVIATION_CHECK_TEMPLATES.LINE_CHECK.estimatedDowntimeHours,
      notes: AVIATION_CHECK_TEMPLATES.LINE_CHECK.description
    });

    // --- 3. A_CHECK (500 Flight Hours) ---
    const nextAThreshold = Math.ceil((currentHours + 1) / 500) * 500;
    const aCheckDueDate = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000);
    // Real-world testing scenario: VT-IND-101 has an OVERDUE check to test health penalties
    let aStatus = 'SCHEDULED';
    if (plane.tailNumber === 'VT-IND-101') {
      aStatus = 'OVERDUE';
    } else if (plane.tailNumber === 'IAF-SB-055') {
      aStatus = 'DUE';
    }
    checksToInsert.push({
      aircraftId: plane.id,
      checkType: 'A_CHECK',
      intervalHours: new Prisma.Decimal(AVIATION_CHECK_TEMPLATES.A_CHECK.intervalHours),
      dueAtHours: new Prisma.Decimal(nextAThreshold),
      dueAtCycles: currentCycles + 250,
      dueAtDate: aCheckDueDate,
      dueDate: aCheckDueDate,
      status: aStatus,
      estimatedDowntimeHours: AVIATION_CHECK_TEMPLATES.A_CHECK.estimatedDowntimeHours,
      notes: `${AVIATION_CHECK_TEMPLATES.A_CHECK.description} Target milestone: ${nextAThreshold} FH.`
    });

    // --- 4. B_CHECK (1,500 Flight Hours) ---
    const nextBThreshold = Math.ceil((currentHours + 1) / 1500) * 1500;
    const bCheckDueDate = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000);
    checksToInsert.push({
      aircraftId: plane.id,
      checkType: 'B_CHECK',
      intervalHours: new Prisma.Decimal(AVIATION_CHECK_TEMPLATES.B_CHECK.intervalHours),
      dueAtHours: new Prisma.Decimal(nextBThreshold),
      dueAtCycles: currentCycles + 750,
      dueAtDate: bCheckDueDate,
      dueDate: bCheckDueDate,
      status: 'SCHEDULED',
      estimatedDowntimeHours: AVIATION_CHECK_TEMPLATES.B_CHECK.estimatedDowntimeHours,
      notes: `${AVIATION_CHECK_TEMPLATES.B_CHECK.description} Target milestone: ${nextBThreshold} FH.`
    });

    // --- 5. C_CHECK (4,000 Flight Hours) ---
    const nextCThreshold = Math.ceil((currentHours + 1) / 4000) * 4000;
    const cCheckDueDate = new Date(now.getTime() + 730 * 24 * 60 * 60 * 1000);
    checksToInsert.push({
      aircraftId: plane.id,
      checkType: 'C_CHECK',
      intervalHours: new Prisma.Decimal(AVIATION_CHECK_TEMPLATES.C_CHECK.intervalHours),
      dueAtHours: new Prisma.Decimal(nextCThreshold),
      dueAtCycles: currentCycles + 2000,
      dueAtDate: cCheckDueDate,
      dueDate: cCheckDueDate,
      status: 'SCHEDULED',
      estimatedDowntimeHours: AVIATION_CHECK_TEMPLATES.C_CHECK.estimatedDowntimeHours,
      notes: `${AVIATION_CHECK_TEMPLATES.C_CHECK.description} Target milestone: ${nextCThreshold} FH.`
    });

    // --- 6. D_CHECK (25,000 Flight Hours) ---
    const nextDThreshold = Math.ceil((currentHours + 1) / 25000) * 25000;
    const dCheckDueDate = new Date(now.getTime() + 2190 * 24 * 60 * 60 * 1000);
    checksToInsert.push({
      aircraftId: plane.id,
      checkType: 'D_CHECK',
      intervalHours: new Prisma.Decimal(AVIATION_CHECK_TEMPLATES.D_CHECK.intervalHours),
      dueAtHours: new Prisma.Decimal(nextDThreshold),
      dueAtCycles: currentCycles + 12500,
      dueAtDate: dCheckDueDate,
      dueDate: dCheckDueDate,
      status: 'SCHEDULED',
      estimatedDowntimeHours: AVIATION_CHECK_TEMPLATES.D_CHECK.estimatedDowntimeHours,
      notes: `${AVIATION_CHECK_TEMPLATES.D_CHECK.description} Target milestone: ${nextDThreshold} FH.`
    });

    // --- 7. ENGINE_INSPECTION (2,500 Flight Hours) ---
    const nextEngineThreshold = Math.ceil((currentHours + 1) / 2500) * 2500;
    const engineDueDate = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
    checksToInsert.push({
      aircraftId: plane.id,
      checkType: 'ENGINE_INSPECTION',
      intervalHours: new Prisma.Decimal(AVIATION_CHECK_TEMPLATES.ENGINE_INSPECTION.intervalHours),
      dueAtHours: new Prisma.Decimal(nextEngineThreshold),
      dueAtCycles: currentCycles + 1500,
      dueAtDate: engineDueDate,
      dueDate: engineDueDate,
      status: 'SCHEDULED',
      estimatedDowntimeHours: AVIATION_CHECK_TEMPLATES.ENGINE_INSPECTION.estimatedDowntimeHours,
      notes: `${AVIATION_CHECK_TEMPLATES.ENGINE_INSPECTION.description} Engine type: ${plane.engineType || 'Turbofan'}.`
    });

    // --- 8. COMPONENT_REPLACEMENT (10,000 Flight Hours) ---
    const nextCompThreshold = Math.ceil((currentHours + 1) / 10000) * 10000;
    const compDueDate = new Date(now.getTime() + 1460 * 24 * 60 * 60 * 1000);
    checksToInsert.push({
      aircraftId: plane.id,
      checkType: 'COMPONENT_REPLACEMENT',
      intervalHours: new Prisma.Decimal(AVIATION_CHECK_TEMPLATES.COMPONENT_REPLACEMENT.intervalHours),
      dueAtHours: new Prisma.Decimal(nextCompThreshold),
      dueAtCycles: currentCycles + 5000,
      dueAtDate: compDueDate,
      dueDate: compDueDate,
      status: 'SCHEDULED',
      estimatedDowntimeHours: AVIATION_CHECK_TEMPLATES.COMPONENT_REPLACEMENT.estimatedDowntimeHours,
      notes: AVIATION_CHECK_TEMPLATES.COMPONENT_REPLACEMENT.description
    });

    // Insert all 8 checks
    for (const checkData of checksToInsert) {
      await prisma.maintenanceCheck.create({ data: checkData });
      totalSeeded++;
      console.log(`   ↳ [${checkData.checkType.padEnd(21)}] Status: ${checkData.status.padEnd(9)} | Interval: ${String(checkData.intervalHours).padStart(7)} hrs | DueAt: ${checkData.dueAtHours} FH`);
    }

    // Auto-sync health score for this aircraft
    const overdueCount = checksToInsert.filter(c => c.status === 'OVERDUE').length;
    let newHealthScore = 100 - (overdueCount * 20);
    if (plane.status === 'GROUNDED') newHealthScore -= 30;
    newHealthScore = Math.max(0, Math.min(100, newHealthScore));

    await prisma.aircraft.update({
      where: { id: plane.id },
      data: { healthScore: newHealthScore }
    });
  }

  console.log(`\n🎉 [Completed] All 8 Standard Check Types Seeded Successfully!`);
  console.log(`📊 Total Maintenance Checks Created: ${totalSeeded}`);
}

seed()
  .catch((e) => {
    console.error('❌ Seeding failed with error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });