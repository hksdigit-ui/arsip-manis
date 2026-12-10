import { sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { documentSequences } from '../db/schema.ts';

type DbExecutor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function nextSequenceNumber(
  tx: DbExecutor,
  seqKey: string
): Promise<number> {
  const result = await tx
    .insert(documentSequences)
    .values({
      seqKey,
      lastNumber: 1,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: documentSequences.seqKey,
      set: {
        lastNumber: sql`${documentSequences.lastNumber} + 1`,
        updatedAt: new Date(),
      },
    })
    .returning({ lastNumber: documentSequences.lastNumber });

  return result[0].lastNumber;
}

export async function generateLoanRequestNumber(tx: DbExecutor): Promise<string> {
  const year = new Date().getFullYear();
  const num = await nextSequenceNumber(tx, `PJM:${year}`);
  return `PJM/ARSIP/${year}/${String(num).padStart(4, '0')}`;
}

export async function generateBeritaAcaraNumber(tx: DbExecutor): Promise<string> {
  const year = new Date().getFullYear();
  const num = await nextSequenceNumber(tx, `BA-PJM:${year}`);
  return `BA-PJM/ARSIP/${year}/${String(num).padStart(4, '0')}`;
}

export async function generateBeritaAcaraReturnNumber(tx: DbExecutor): Promise<string> {
  const year = new Date().getFullYear();
  const num = await nextSequenceNumber(tx, `BA-KMB:${year}`);
  return `BA-KMB/ARSIP/${year}/${String(num).padStart(4, '0')}`;
}

export async function generateReturnNumber(tx: DbExecutor): Promise<string> {
  const year = new Date().getFullYear();
  const num = await nextSequenceNumber(tx, `KMB:${year}`);
  return `KMB/ARSIP/${year}/${String(num).padStart(4, '0')}`;
}

export async function generateArchiveCode(
  tx: DbExecutor,
  categoryCode: string
): Promise<string> {
  const cleanCode = categoryCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'ARS';
  const year = new Date().getFullYear();
  const num = await nextSequenceNumber(tx, `ARCHIVE:${cleanCode}:${year}`);
  return `${cleanCode}-${year}-${String(num).padStart(4, '0')}`;
}
