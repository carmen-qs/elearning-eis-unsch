import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client.js';

export type AiPrismaClient = PrismaClient;

export function createPrismaClient(url: string): AiPrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}
