import { DomainError } from '../../../domain/errors.js';
import type { SecurityEventType } from '../../ports/audit-log.js';
import type { Deps } from '../deps.js';
import { requireDirector } from '../require-director.js';

/** Spec 017 (US4, data-model.md §1.3): tipos del historial de incorporación. */
export const ONBOARDING_EVENT_TYPES = [
  'teacher_application.submitted',
  'teacher_application.approved',
  'teacher_application.rejected',
  'teacher_invitation.created',
  'teacher_invitation.resent',
  'teacher_invitation.revoked',
  'teacher_invitation.accepted',
  'teacher_invitation.expired',
  'teacher_role.removed',
] as const satisfies readonly SecurityEventType[];
export type OnboardingEventType = (typeof ONBOARDING_EVENT_TYPES)[number];

export interface OnboardingEvent {
  id: string;
  type: OnboardingEventType;
  actor: { id: string; name: string } | null;
  target: { id: string; name: string; email: string } | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

/** FR-023: quién hizo qué a quién, del más reciente al más antiguo; solo para la Dirección. */
export async function listOnboardingEvents(
  deps: Deps,
  input: { actorId: string; userId?: string; type?: string; limit: number; cursor?: string },
): Promise<{ items: OnboardingEvent[]; nextCursor: string | null }> {
  await requireDirector(deps, input.actorId);
  if (input.type && !(ONBOARDING_EVENT_TYPES as readonly string[]).includes(input.type)) {
    throw new DomainError('VALIDATION_ERROR', 'Los datos enviados no son válidos', [
      { campo: 'type', motivo: 'El tipo de evento no es de incorporación' },
    ]);
  }
  const page = await deps.securityEvents.list(
    {
      types: input.type ? [input.type as OnboardingEventType] : ONBOARDING_EVENT_TYPES,
      ...(input.userId ? { involving: input.userId } : {}),
    },
    { limit: input.limit, ...(input.cursor ? { cursor: input.cursor } : {}) },
  );
  // Nombres actuales de las cuentas involucradas (una lectura por cuenta distinta de la página).
  const ids = new Set<string>();
  for (const e of page.items) {
    if (e.userId) ids.add(e.userId);
    const actor = (e.metadata as { actorId?: unknown } | undefined)?.actorId;
    if (typeof actor === 'string') ids.add(actor);
  }
  const users = new Map(
    (await Promise.all([...ids].map((id) => deps.users.findById(id))))
      .filter((u) => u !== null)
      .map((u) => [u.id, u]),
  );
  return {
    items: page.items.map((e) => {
      const metadata = (e.metadata ?? {}) as Record<string, unknown>;
      const a =
        typeof metadata['actorId'] === 'string' ? users.get(metadata['actorId']) : undefined;
      const t = e.userId ? users.get(e.userId) : undefined;
      return {
        id: e.id,
        type: e.type as OnboardingEventType,
        actor: a ? { id: a.id, name: a.name } : null,
        target: t ? { id: t.id, name: t.name, email: t.email } : null,
        metadata,
        createdAt: e.createdAt,
      };
    }),
    nextCursor: page.nextCursor,
  };
}
