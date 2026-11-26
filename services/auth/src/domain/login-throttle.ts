/** FR-013: 5 fallos en un minuto bloquean el acceso durante 15 minutos (por IP y por cuenta). */
export const LOGIN_FAIL_LIMIT = 5;
export const LOGIN_FAIL_WINDOW_SECONDS = 60;
export const LOGIN_LOCK_SECONDS = 900;

/** Hallazgo 6: tope de registros por IP y hora (holgado: una IP universitaria es compartida). */
export const REGISTER_LIMIT_PER_IP = 20;
export const REGISTER_WINDOW_SECONDS = 3600;
