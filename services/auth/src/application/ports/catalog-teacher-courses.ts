/** Spec 017 (R-05): cursos de un docente que impiden quitarle el rol. */
export interface ActiveCourse {
  id: string;
  title: string;
  status: 'published' | 'in_review' | 'coming_soon';
}

export interface CatalogTeacherCourses {
  /** Cursos publicados, en revisión o «Próximamente». Lanza `CATALOG_UNAVAILABLE` si el catálogo no responde. */
  activeCourses(teacherId: string): Promise<ActiveCourse[]>;
}
