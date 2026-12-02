/**
 * Reglas del panel del profesionista: cómo se resume el avance de cada usuario
 * asignado. Funciones puras, sin base de datos (pruebas en seguimiento.spec.ts).
 */

export type Permisos = { mediciones: boolean; comidas: boolean; rutinas: boolean; fotos: boolean };
export type EstadoSeguimiento = 'al_dia' | 'requiere_atencion' | 'sin_actividad';

/** Días sin registrar nada a partir de los cuales el usuario aparece «sin actividad». */
export const DIAS_SIN_ACTIVIDAD = 7;
/** Por debajo de este porcentaje de sesiones completadas, el usuario requiere atención. */
export const ADHERENCIA_MINIMA = 50;
/** Días con exceso de calorías (de los últimos 7) a partir de los cuales requiere atención. */
export const DIAS_EXCESO_ALERTA = 4;

const DIA = 86_400_000;

/** Cambio desde la primera medición; null si no hay ninguna. */
export function cambioDePeso(mediciones: { pesoKg: number }[]) {
  if (!mediciones.length) return null;
  return Math.round((mediciones[mediciones.length - 1].pesoKg - mediciones[0].pesoKg) * 10) / 10;
}

/** Porcentaje (0 a 100) de sesiones programadas que se completaron. */
export function adherencia(completadas: number, programadas: number) {
  if (programadas <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((completadas / programadas) * 100)));
}

/** La fecha más reciente de una lista, en formato ISO; null si no hay ninguna. */
export function ultimaDe(fechas: (string | Date | null | undefined)[]) {
  const tiempos = fechas.filter((f): f is string | Date => !!f).map((f) => new Date(f).getTime()).filter((t) => !Number.isNaN(t));
  return tiempos.length ? new Date(Math.max(...tiempos)).toISOString() : null;
}

/**
 * @param d.adherencia null si el usuario no autorizó sus rutinas o aún no tiene una.
 * @param d.diasConExceso null si no autorizó sus comidas.
 */
export function estadoSeguimiento(d: { ultimaActividad: string | null; adherencia: number | null; diasConExceso: number | null }, ahora = new Date()): EstadoSeguimiento {
  if (!d.ultimaActividad || ahora.getTime() - new Date(d.ultimaActividad).getTime() > DIAS_SIN_ACTIVIDAD * DIA) return 'sin_actividad';
  if (d.adherencia !== null && d.adherencia < ADHERENCIA_MINIMA) return 'requiere_atencion';
  if (d.diasConExceso !== null && d.diasConExceso >= DIAS_EXCESO_ALERTA) return 'requiere_atencion';
  return 'al_dia';
}
