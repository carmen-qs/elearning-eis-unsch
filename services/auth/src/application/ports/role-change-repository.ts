import type { Role } from '../../domain/role.js';
import type { UserRecord } from './user-repository.js';

/** Spec 017 (data-model.md §1.3): origen del cambio de rol. */
export type RoleChangeSource = 'manual' | 'application' | 'invitation' | 'removal';

/** `role_changes` (data-model.md): quién cambió qué rol, de cuál a cuál y cuándo. */
export interface RoleChangeRepository {
  /**
   * Cambia el rol y registra el cambio en una sola transacción.
   * Lanza `NOT_FOUND` si la cuenta no existe.
   */
  change(input: {
    targetUserId: string;
    changedBy: string;
    toRole: Role;
    source?: RoleChangeSource;
  }): Promise<UserRecord>;
}
