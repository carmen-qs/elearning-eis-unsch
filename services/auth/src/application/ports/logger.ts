/** Subconjunto del logger (pino lo satisface) para no acoplar application a un framework. */
export interface AppLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}
