const prisma = require('../prisma');

const SEQUENCE_NAME = 'wo_number_seq';
let currentActiveYear = new Date().getFullYear();

/**
 * Database Sequence Bootstrapper & Auto-Sync
 */
async function initWorkOrderSequence() {
  try {
    await prisma.$executeRawUnsafe(
      `CREATE SEQUENCE IF NOT EXISTS ${SEQUENCE_NAME} START WITH 1 INCREMENT BY 1;`
    );

    const year = new Date().getFullYear();
    currentActiveYear = year;
    const pattern = `WO-${year}-%`;

    const rows = await prisma.$queryRawUnsafe(
      `SELECT MAX(split_part(wo_number, '-', 3)::int) as max_seq 
       FROM work_orders 
       WHERE wo_number LIKE '${pattern}';`
    );

    const maxVal = rows[0]?.max_seq;
    if (maxVal && maxVal > 0) {
      await prisma.$executeRawUnsafe(`SELECT setval('${SEQUENCE_NAME}', ${maxVal}, true);`);
      console.log(`🔢 [WorkOrder Service] Sequence synchronized to ${maxVal}. Next WO will be ${maxVal + 1}.`);
    } else {
      await prisma.$executeRawUnsafe(`SELECT setval('${SEQUENCE_NAME}', 1, false);`);
      console.log(`🔢 [WorkOrder Service] Sequence initialized fresh for year ${year} at 0001.`);
    }
  } catch (error) {
    console.error('❌ [WorkOrder Service] Sequence initialization error:', error.message);
    throw error;
  }
}

/**
 * Atomic Work Order Number Generator (WO-YYYY-XXXX)
 */
async function generateWorkOrderNumber() {
  const currentYear = new Date().getFullYear();

  if (currentYear !== currentActiveYear) {
    console.log(`📅 [WorkOrder Service] New Year rollover: ${currentActiveYear} -> ${currentYear}. Resetting sequence.`);
    await initWorkOrderSequence();
  }

  try {
    const seqResult = await prisma.$queryRawUnsafe(`SELECT nextval('${SEQUENCE_NAME}') as next_seq;`);
    const seqNum = Number(seqResult[0].next_seq);
    const formattedSeq = String(seqNum).padStart(4, '0');
    return `WO-${currentYear}-${formattedSeq}`;
  } catch (error) {
    if (error.message && error.message.includes('does not exist')) {
      await initWorkOrderSequence();
      const retryResult = await prisma.$queryRawUnsafe(`SELECT nextval('${SEQUENCE_NAME}') as next_seq;`);
      const seqNum = Number(retryResult[0].next_seq);
      return `WO-${currentYear}-${String(seqNum).padStart(4, '0')}`;
    }
    throw error;
  }
}

module.exports = {
  initWorkOrderSequence,
  generateWorkOrderNumber
};