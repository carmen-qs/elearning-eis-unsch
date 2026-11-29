import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client.js';

export type ProgressPrismaClient = PrismaClient;

export function createPrismaClient(url: string): ProgressPrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}
