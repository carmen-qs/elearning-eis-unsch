import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client.js';

export interface ClientUrls {
  primaryUrl: string;
  replicaUrl?: string | undefined;
}

export interface Clients<T> {
  /** Escrituras y transacciones: siempre el primario. */
  write: T;
  /** Lecturas públicas: la réplica si existe (con respaldo, ver `ReadExecutor`); si no, el primario. */
  read: T;
}

/** Elige los clientes según haya o no réplica (principio VI). Pura y probada sin base de datos. */
export function selectClients<T>(urls: ClientUrls, create: (url: string) => T): Clients<T> {
  const write = create(urls.primaryUrl);
  const replica = urls.replicaUrl?.trim();
  if (!replica || replica === urls.primaryUrl) return { write, read: write };
  return { write, read: create(replica) };
}

export type CatalogPrismaClient = PrismaClient;

/** Crea los clientes reales. Las migraciones usan DIRECT_URL aparte (prisma.config.ts). */
export function createPrismaClients(urls: ClientUrls): Clients<CatalogPrismaClient> {
  return selectClients(
    urls,
    (url) => new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }),
  );
}

export async function disconnectClients(clients: Clients<CatalogPrismaClient>): Promise<void> {
  await clients.write.$disconnect();
  if (clients.read !== clients.write) await clients.read.$disconnect();
}
