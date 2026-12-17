import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';

export * from './generated/prisma/client';

export interface CreatePrismaClientOptions {
  connectionString: string;
  /** Upper bound of pooled connections per process. */
  maxConnections?: number;
}

/**
 * Builds a Prisma client on top of node-postgres (Prisma 7 driver adapters).
 * Each deployable (API, worker) owns exactly one instance for its lifetime.
 */
export function createPrismaClient({
  connectionString,
  maxConnections = 10,
}: CreatePrismaClientOptions): PrismaClient {
  const adapter = new PrismaPg({ connectionString, max: maxConnections });
  return new PrismaClient({ adapter });
}
