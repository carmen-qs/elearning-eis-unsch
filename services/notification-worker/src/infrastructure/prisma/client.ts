import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client.js';

export type NotificationPrismaClient = PrismaClient;

export function createPrismaClient(url: string): NotificationPrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}
