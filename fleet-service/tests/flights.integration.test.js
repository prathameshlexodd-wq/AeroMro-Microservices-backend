
require('dotenv').config();

// Always use the isolated test database.
const testDatabaseUrl = new URL(process.env.DATABASE_URL);
testDatabaseUrl.pathname = '/fleet_test_db';
process.env.DATABASE_URL = testDatabaseUrl.toString();

const {
  test,
  before,
  after,
  afterEach
} = require('node:test');

const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');

const prisma = require('../src/prisma');
const app = require('../src/server');

const server = http.createServer(app);

let baseUrl;
let aircraftId;

const internalSecret =
  process.env.INTERNAL_SERVICE_SECRET ||
  'aeromro_internal_mesh_secret_key_2026';

before(async () => {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  if (aircraftId) {
    await prisma.flightLog.deleteMany({
      where: { aircraftId }
    });

    await prisma.maintenanceCheck.deleteMany({
      where: { aircraftId }
    });

    await prisma.aircraft.delete({
      where: { id: aircraftId }
    });

    aircraftId = null;
  }
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();
});

test('recording a flight should atomically update aircraft hours and cycles', async () => {
  const uniqueId = randomUUID().slice(0, 8);

  // 1. Create a test aircraft.
  const aircraft = await prisma.aircraft.create({
    data: {
      tailNumber: `D21-${uniqueId}`,
      model: 'A320',
      manufacturer: 'Airbus',
      serialNumber: `SN-${uniqueId}`,
      baseAirport: 'HYD',
      totalFlightHours: 100,
      totalCycles: 50
    }
  });

  aircraftId = aircraft.id;

  // 2. Submit a completed flight.
  const response = await fetch(`${baseUrl}/api/fleet/flights`, {
    method: 'POST',

    headers: {
      'Content-Type': 'application/json',
      'x-internal-secret': internalSecret,
      'x-user-id': 'day21-test-user',
      'x-user-role': 'TECHNICIAN'
    },

    body: JSON.stringify({
      aircraftId: aircraft.id,
      route: 'HYD-BOM',
      origin: 'HYD',
      destination: 'BOM',
      flightHours: 2.5,
      cycles: 1,
      flightDate: '2026-10-30',
      source: 'MANUAL'
    })
  });

  const result = await response.json();

  // 3. Verify the API response.
  assert.equal(
    response.status,
    201,
    JSON.stringify(result)
  );

  assert.equal(result.status, 'SUCCESS');

  // 4. Verify that the flight log was saved.
  const savedFlight = await prisma.flightLog.findUnique({
    where: { id: result.data.flightLog.id }
  });

  assert.ok(savedFlight, 'Flight log should exist in the database');

  // 5. Verify the aircraft totals.
  const updatedAircraft = await prisma.aircraft.findUnique({
    where: { id: aircraft.id }
  });

  assert.equal(
    Number(updatedAircraft.totalFlightHours),
    102.5,
    'Aircraft flight hours should increase from 100 to 102.5'
  );

  assert.equal(
    updatedAircraft.totalCycles,
    51,
    'Aircraft cycles should increase from 50 to 51'
  );
});

test('failed aircraft metric update should roll back the flight log', async () => {
  const uniqueId = randomUUID().slice(0, 8);

  // 1. Create a test aircraft.
  const aircraft = await prisma.aircraft.create({
    data: {
      tailNumber: `D21-RB-${uniqueId}`,
      model: 'A320',
      manufacturer: 'Airbus',
      serialNumber: `RB-${uniqueId}`,
      baseAirport: 'HYD',
      totalFlightHours: 100,
      totalCycles: 50
    }
  });

  aircraftId = aircraft.id;

  try {
    // 2. Remove any leftover test trigger/function.
    await prisma.$executeRawUnsafe(`
      DROP TRIGGER IF EXISTS day21_reject_metrics ON aircraft
    `);

    await prisma.$executeRawUnsafe(`
      DROP FUNCTION IF EXISTS day21_reject_metrics_update()
    `);

    // 3. Create a PostgreSQL function that deliberately fails
    // when flight hours or cycles are updated.
    await prisma.$executeRawUnsafe(`
      CREATE FUNCTION day21_reject_metrics_update()
      RETURNS TRIGGER AS $$
      BEGIN
        IF NEW.total_flight_hours IS DISTINCT FROM OLD.total_flight_hours
           OR NEW.total_cycles IS DISTINCT FROM OLD.total_cycles
        THEN
          RAISE EXCEPTION 'Simulated Day 21 metrics update failure';
        END IF;

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);

    // 4. Attach the function to the aircraft table.
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER day21_reject_metrics
      BEFORE UPDATE ON aircraft
      FOR EACH ROW
      EXECUTE FUNCTION day21_reject_metrics_update()
    `);

    // 5. Submit a flight.
    const response = await fetch(`${baseUrl}/api/fleet/flights`, {
      method: 'POST',

      headers: {
        'Content-Type': 'application/json',
        'x-internal-secret': internalSecret,
        'x-user-id': 'day21-rollback-test',
        'x-user-role': 'TECHNICIAN'
      },

      body: JSON.stringify({
        aircraftId: aircraft.id,
        route: 'HYD-BOM',
        origin: 'HYD',
        destination: 'BOM',
        flightHours: 2.5,
        cycles: 1,
        flightDate: '2026-10-30',
        source: 'MANUAL'
      })
    });

    const result = await response.json();

    // 6. The API should report a failure.
    assert.equal(
      response.status,
      500,
      JSON.stringify(result)
    );

    // 7. Verify that the flight log was rolled back.
    const flightLogCount = await prisma.flightLog.count({
      where: { aircraftId: aircraft.id }
    });

    assert.equal(
      flightLogCount,
      0,
      'Flight log must not remain after transaction failure'
    );

    // 8. Verify that aircraft metrics were not changed.
    const unchangedAircraft = await prisma.aircraft.findUnique({
      where: { id: aircraft.id }
    });

    assert.equal(
      Number(unchangedAircraft.totalFlightHours),
      100,
      'Flight hours must remain unchanged'
    );

    assert.equal(
      unchangedAircraft.totalCycles,
      50,
      'Cycles must remain unchanged'
    );

  } finally {
    // 9. Remove the temporary database trigger.
    await prisma.$executeRawUnsafe(`
      DROP TRIGGER IF EXISTS day21_reject_metrics ON aircraft
    `);

    await prisma.$executeRawUnsafe(`
      DROP FUNCTION IF EXISTS day21_reject_metrics_update()
    `);
  }
});
