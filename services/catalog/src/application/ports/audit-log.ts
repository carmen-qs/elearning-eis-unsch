/** Identificador opaco de la transacción de base de datos en curso (lo define el adaptador). */
export type TxHandle = unknown;

/** FR-030: cambios sensibles con quién, cuándo y valor anterior y nuevo. `data-model.md` `audit_log.action`. */
export interface AuditEntry {
  courseId?: string | null;
  actorId: string;
  action: string;
  before?: unknown;
  after?: unknown;
  requestId: string;
}

export interface AuditLog {
  /** Si se pasa `tx`, se escribe en la misma transacción del cambio de negocio. */
  record(entry: AuditEntry, tx?: TxHandle): Promise<void>;
}
