import { adherencia, cambioDePeso, estadoSeguimiento, ultimaDe } from './seguimiento';

const ahora = new Date('2026-12-02T12:00:00Z');
const hace = (dias: number) => new Date(ahora.getTime() - dias * 86_400_000).toISOString();

describe('Cambio de peso', () => {
  it('resta la primera medición de la última', () => {
    expect(cambioDePeso([{ pesoKg: 82 }, { pesoKg: 81.3 }, { pesoKg: 79.6 }])).toBe(-2.4);
  });
  it('con una sola medición no hay cambio; sin mediciones no se sabe', () => {
    expect(cambioDePeso([{ pesoKg: 82 }])).toBe(0);
    expect(cambioDePeso([])).toBeNull();
  });
});

describe('Adherencia', () => {
  it('es el porcentaje de sesiones completadas', () => {
    expect(adherencia(2, 3)).toBe(67);
    expect(adherencia(3, 3)).toBe(100);
  });
  it('nunca sale de 0 a 100 y sin sesiones programadas es 0', () => {
    expect(adherencia(5, 3)).toBe(100);
    expect(adherencia(1, 0)).toBe(0);
  });
});

describe('Última actividad', () => {
  it('toma la fecha más reciente e ignora las vacías', () => {
    expect(ultimaDe([hace(5), null, hace(1), undefined])).toBe(hace(1));
    expect(ultimaDe([null, undefined])).toBeNull();
  });
});

describe('Estado de seguimiento', () => {
  const base = { ultimaActividad: hace(1), adherencia: 80, diasConExceso: 1 };

  it('al día cuando registra y cumple', () => {
    expect(estadoSeguimiento(base, ahora)).toBe('al_dia');
  });
  it('sin actividad si nunca registró o lleva más de 7 días', () => {
    expect(estadoSeguimiento({ ...base, ultimaActividad: null }, ahora)).toBe('sin_actividad');
    expect(estadoSeguimiento({ ...base, ultimaActividad: hace(9) }, ahora)).toBe('sin_actividad');
    expect(estadoSeguimiento({ ...base, ultimaActividad: hace(6) }, ahora)).toBe('al_dia');
  });
  it('requiere atención con poca adherencia o muchos días de exceso', () => {
    expect(estadoSeguimiento({ ...base, adherencia: 40 }, ahora)).toBe('requiere_atencion');
    expect(estadoSeguimiento({ ...base, diasConExceso: 4 }, ahora)).toBe('requiere_atencion');
  });
  it('lo que el usuario no autorizó no cuenta en su contra', () => {
    expect(estadoSeguimiento({ ...base, adherencia: null, diasConExceso: null }, ahora)).toBe('al_dia');
  });
});
