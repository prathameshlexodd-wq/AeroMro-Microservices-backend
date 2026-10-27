-- AlterEnum
ALTER TYPE "CheckType" ADD VALUE 'LINE_CHECK';

-- AlterTable
ALTER TABLE "maintenance_checks" ADD COLUMN     "due_date" TIMESTAMP(3),
ADD COLUMN     "interval_hours" DECIMAL(10,2);
