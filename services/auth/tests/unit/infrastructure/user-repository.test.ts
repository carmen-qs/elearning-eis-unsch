import { describe, expect, it, vi } from 'vitest';
import { PrismaUserRepository } from '../../../src/infrastructure/prisma/user-repository.js';

// ADR-014 (hallazgo 5): las consultas de autenticación leen SIEMPRE del primario.
const fakeClient = () => ({
  user: {
    findUnique: vi.fn(async () => null),
    count: vi.fn(async () => 0),
    create: vi.fn(),
    update: vi.fn(),
  },
});

describe('PrismaUserRepository: lecturas de autenticación desde el primario (ADR-014)', () => {
  it('findByEmail, findById y hasDirector usan el cliente de escritura y nunca la réplica', async () => {
    const write = fakeClient();
    const read = fakeClient();
    const repo = new PrismaUserRepository({ write, read } as never);
    await repo.findByEmail('a@b.pe');
    await repo.findById('id');
    await repo.hasDirector();
    expect(write.user.findUnique).toHaveBeenCalledTimes(2);
    expect(write.user.count).toHaveBeenCalledTimes(1);
    expect(read.user.findUnique).not.toHaveBeenCalled();
    expect(read.user.count).not.toHaveBeenCalled();
  });
});
