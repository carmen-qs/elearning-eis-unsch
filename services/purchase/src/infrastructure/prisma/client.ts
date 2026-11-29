import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client.js';

export type PurchasePrismaClient = PrismaClient;

/** Un solo cliente: escrituras y lecturas van al primario por PgBouncer (las lecturas son de usuario, no públicas). */
export function createPrismaClient(url: string): PurchasePrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}
