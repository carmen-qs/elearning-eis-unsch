/** Spec 017 (US1, data-model.md §1.1 `TeacherApplication`). */
export const REAPPLY_AFTER_DAYS = 30;
const DAY_MS = 86_400_000;

export type ApplicationStatus = 'pending' | 'approved' | 'rejected' | 'approved_by_invitation';

export interface ApplicationFields {
  specialty: string;
  bio: string;
  profileUrl: string;
  proposedTitle: string;
  proposedSummary: string;
}

type Issue = { campo: string; motivo: string };
export type ApplicationCheck =
  { ok: true; value: ApplicationFields } | { ok: false; issues: Issue[] };

const LIMITS: Array<[keyof ApplicationFields, number, number, string]> = [
  ['specialty', 3, 120, 'La especialidad debe tener entre 3 y 120 caracteres'],
  ['bio', 50, 2000, 'La presentación debe tener entre 50 y 2 000 caracteres'],
  ['proposedTitle', 5, 120, 'El título del curso propuesto debe tener entre 5 y 120 caracteres'],
  [
    'proposedSummary',
    20,
    1000,
    'El resumen del curso propuesto debe tener entre 20 y 1 000 caracteres',
  ],
];

/** Solo `https://` y como máximo 300 caracteres: un enlace `javascript:` o `http:` nunca llega a la Dirección. */
function isProfileUrl(raw: string): boolean {
  if (raw.length > 300) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname.includes('.');
  } catch {
    return false;
  }
}

export function validateApplication(input: ApplicationFields): ApplicationCheck {
  const value: ApplicationFields = {
    specialty: input.specialty.trim(),
    bio: input.bio.trim(),
    profileUrl: input.profileUrl.trim(),
    proposedTitle: input.proposedTitle.trim(),
    proposedSummary: input.proposedSummary.trim(),
  };
  const issues: Issue[] = [];
  for (const [field, min, max, motivo] of LIMITS) {
    const n = [...value[field]].length;
    if (n < min || n > max) issues.push({ campo: field, motivo });
  }
  if (!isProfileUrl(value.profileUrl)) {
    issues.push({
      campo: 'profileUrl',
      motivo: 'El enlace debe empezar con https:// y tener como máximo 300 caracteres',
    });
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, value };
}

/** Tras un rechazo, la persona puede volver a postular a los 30 días de la decisión (FR-003). */
export function canApplyAt(rejectedAt: Date): Date {
  return new Date(rejectedAt.getTime() + REAPPLY_AFTER_DAYS * DAY_MS);
}
