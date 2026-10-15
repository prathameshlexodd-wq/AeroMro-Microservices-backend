const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient({
  log: ['query', 'info', 'warn', 'error'], // Terminal me query logs dikhane ke liye
});

module.exports = prisma;