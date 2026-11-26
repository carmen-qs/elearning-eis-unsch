import { vi } from 'vitest';
import type { Deps } from '../../src/application/use-cases/deps.js';
import {
  FakeAuditLog,
  FakeClock,
  FakeEmailSender,
  FakeEmailTokenRepository,
  FakeOpaqueTokens,
  FakePasswordHasher,
  FakeResendLimiter,
  FakeUserRepository,
} from './fakes/index.js';

export function makeDeps() {
  const clock = new FakeClock();
  const users = new FakeUserRepository(clock);
  const emailTokens = new FakeEmailTokenRepository(clock);
  const emailSender = new FakeEmailSender();
  const audit = new FakeAuditLog(clock);
  const logger = { warn: vi.fn() };
  const deps: Deps = {
    users,
    emailTokens,
    hasher: new FakePasswordHasher(),
    opaque: new FakeOpaqueTokens(),
    emailSender,
    audit,
    clock,
    logger,
    resendLimiter: new FakeResendLimiter(clock),
    webBaseUrl: 'https://eis.test',
  };
  return { deps, clock, users, emailTokens, emailSender, audit, logger };
}

export const ctx = { ip: '203.0.113.7', requestId: 'req-1' };
