import { describe, expect, it, vi } from 'vitest';
import { selectClients } from '../../../src/infrastructure/prisma/client.js';

const factory = () => vi.fn((url: string) => ({ url }));

describe('selectClients', () => {
  it('sin réplica, lectura y escritura usan el mismo cliente del primario', () => {
    const create = factory();
    const { write, read } = selectClients({ primaryUrl: 'primary' }, create);
    expect(write).toBe(read);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith('primary');
  });

  it('con réplica, las lecturas usan la réplica y las escrituras el primario', () => {
    const create = factory();
    const { write, read } = selectClients({ primaryUrl: 'primary', replicaUrl: 'replica' }, create);
    expect(write).toEqual({ url: 'primary' });
    expect(read).toEqual({ url: 'replica' });
    expect(read).not.toBe(write);
  });

  it('una réplica vacía equivale a no tener réplica', () => {
    const create = factory();
    const { write, read } = selectClients({ primaryUrl: 'primary', replicaUrl: '' }, create);
    expect(read).toBe(write);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('si la réplica apunta al mismo URL reutiliza el cliente', () => {
    const create = factory();
    const { write, read } = selectClients({ primaryUrl: 'same', replicaUrl: 'same' }, create);
    expect(read).toBe(write);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
