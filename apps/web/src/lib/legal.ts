/**
 * Spec 018 (FR-002): datos de quien vende, en un solo lugar. Reemplaza cada marcador por el dato real antes de
 * producción (Culqi los revisa al aprobar el comercio). El texto legal de las páginas es una base: conviene que lo
 * revise un abogado.
 */
export const LEGAL = {
  razonSocial: 'QUISPE SOCA LUCY CARMEN',
  ruc: '10706861004',
  direccion: 'Jr. 8 de Octubre, San Juan Bautista, Huamanga, Ayacucho',
  correo: 'lucycarmenquispesoca@gmail.com',
  /** Código de inscripción del banco de datos personales ante la Autoridad Nacional de Protección de Datos. */
  bancoDeDatos: 'En trámite',
  /** Fecha de la versión vigente de los textos legales. */
  vigencia: '11 de diciembre de 2026',
  marca: 'EIS-UNSCH',
} as const;

/** Plazo máximo de respuesta del Libro de Reclamaciones (días hábiles). */
export const PLAZO_RESPUESTA_DIAS_HABILES = 15;
