-- CreateEnum
CREATE TYPE "AircraftStatus" AS ENUM ('ACTIVE', 'IN_MAINTENANCE', 'GROUNDED', 'RETIRED');

-- CreateEnum
CREATE TYPE "CheckType" AS ENUM ('LINE', 'A_CHECK', 'B_CHECK', 'C_CHECK', 'D_CHECK', 'ENGINE_INSPECTION', 'COMPONENT_REPLACEMENT');

-- CreateEnum
CREATE TYPE "CheckStatus" AS ENUM ('SCHEDULED', 'DUE', 'OVERDUE', 'IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "FlightLogSource" AS ENUM ('MANUAL', 'TRACKING');

-- CreateTable
CREATE TABLE "aircraft" (
    "id" TEXT NOT NULL,
    "tail_number" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "manufacturer" TEXT NOT NULL,
    "engine_type" TEXT,
    "serial_number" TEXT NOT NULL,
    "year_manufactured" INTEGER,
    "base_airport" TEXT NOT NULL,
    "total_flight_hours" DECIMAL(10,2) NOT NULL DEFAULT 0.0,
    "total_cycles" INTEGER NOT NULL DEFAULT 0,
    "status" "AircraftStatus" NOT NULL DEFAULT 'ACTIVE',
    "health_score" INTEGER NOT NULL DEFAULT 100,
    "last_maintenance_at" TIMESTAMP(3),
    "retired_at" TIMESTAMP(3),
    "icao24" TEXT,
    "registration" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "aircraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "flight_logs" (
    "id" TEXT NOT NULL,
    "aircraft_id" TEXT NOT NULL,
    "flight_number" TEXT,
    "route" TEXT NOT NULL,
    "origin" TEXT,
    "destination" TEXT,
    "flight_hours" DECIMAL(5,2) NOT NULL,
    "cycles" INTEGER NOT NULL DEFAULT 1,
    "flight_date" TIMESTAMP(3) NOT NULL,
    "departed_at" TIMESTAMP(3),
    "source" "FlightLogSource" NOT NULL DEFAULT 'MANUAL',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "flight_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_checks" (
    "id" TEXT NOT NULL,
    "aircraft_id" TEXT NOT NULL,
    "check_type" "CheckType" NOT NULL,
    "due_at_hours" DECIMAL(10,2),
    "due_at_cycles" INTEGER,
    "due_at_date" TIMESTAMP(3),
    "status" "CheckStatus" NOT NULL DEFAULT 'SCHEDULED',
    "estimated_downtime_hours" INTEGER,
    "completed_at" TIMESTAMP(3),
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "maintenance_checks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "aircraft_tail_number_key" ON "aircraft"("tail_number");

-- CreateIndex
CREATE UNIQUE INDEX "aircraft_serial_number_key" ON "aircraft"("serial_number");

-- CreateIndex
CREATE INDEX "aircraft_status_idx" ON "aircraft"("status");

-- CreateIndex
CREATE INDEX "aircraft_health_score_idx" ON "aircraft"("health_score");

-- CreateIndex
CREATE INDEX "flight_logs_aircraft_id_flight_date_idx" ON "flight_logs"("aircraft_id", "flight_date" DESC);

-- CreateIndex
CREATE INDEX "maintenance_checks_aircraft_id_status_idx" ON "maintenance_checks"("aircraft_id", "status");

-- AddForeignKey
ALTER TABLE "flight_logs" ADD CONSTRAINT "flight_logs_aircraft_id_fkey" FOREIGN KEY ("aircraft_id") REFERENCES "aircraft"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_checks" ADD CONSTRAINT "maintenance_checks_aircraft_id_fkey" FOREIGN KEY ("aircraft_id") REFERENCES "aircraft"("id") ON DELETE CASCADE ON UPDATE CASCADE;
