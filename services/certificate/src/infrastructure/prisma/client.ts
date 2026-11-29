import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client.js';

export type CertificatePrismaClient = PrismaClient;

export function createPrismaClient(url: string): CertificatePrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}
