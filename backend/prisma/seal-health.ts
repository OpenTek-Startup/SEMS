/**
 * Seals the health records still stored in plain text (written before
 * NFR 7.8.2 sealing), in every school. Run once after deploying, with the same
 * DATA_KEY as the server (from .env):
 *
 *   pnpm db:seal-health          seal them
 *   pnpm db:seal-health --check  only count them
 *
 * Safe to run again: sealed fields are left as they are.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';
import { deriveKey } from '../src/core/security/secret-box';
import { needsSealing, sealHealth } from '../src/modules/students/health-crypto';

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});

async function main() {
  const check = process.argv.includes('--check');
  // The server's key, derived the same way (DataKeys): DATA_KEY, or JWT_SECRET in development.
  const base = process.env.DATA_KEY || `jwt:${process.env.JWT_SECRET ?? ''}`;
  if (!process.env.DATA_KEY) console.warn('DATA_KEY is not set: using the development key derived from JWT_SECRET.');
  const key = deriveKey(base, 'health');

  const rows = await prisma.studentHealth.findMany({
    select: { id: true, bloodGroup: true, allergies: true, conditions: true, medications: true, doctorName: true, doctorPhone: true, notes: true },
  });
  const plain = rows.filter((r) => needsSealing(r));
  console.log(`${rows.length} health record(s); ${plain.length} still in plain text.`);
  if (check || plain.length === 0) return;

  for (const r of plain) {
    const { id, ...fields } = r;
    await prisma.studentHealth.update({ where: { id }, data: sealHealth(key, fields) });
  }
  console.log(`${plain.length} health record(s) sealed.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
