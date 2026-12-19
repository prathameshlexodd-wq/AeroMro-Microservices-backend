-- CreateEnum
CREATE TYPE "WoSyncStatus" AS ENUM ('IDLE', 'TRIGGERING', 'LINKED');

-- AlterTable
ALTER TABLE "aircraft" ADD COLUMN     "active_maintenance_wo_number" TEXT,
ADD COLUMN     "active_maintenance_work_order_id" TEXT;

-- AlterTable
ALTER TABLE "maintenance_checks" ADD COLUMN     "wo_sync_started_at" TIMESTAMP(3),
ADD COLUMN     "wo_sync_status" "WoSyncStatus" NOT NULL DEFAULT 'IDLE',
ADD COLUMN     "work_order_id" TEXT,
ADD COLUMN     "work_order_number" TEXT;
