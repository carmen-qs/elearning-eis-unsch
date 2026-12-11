/** Spec 017 (R-06): cuenta de destino de una transferencia, leída de auth. */
export interface TeacherProfile {
  id: string;
  name: string;
  role: 'student' | 'teacher' | 'director';
}

export interface TeacherDirectory {
  /** `null` si la cuenta no existe; lanza `SERVICE_UNAVAILABLE` si auth no responde. */
  profile(userId: string): Promise<TeacherProfile | null>;
}
