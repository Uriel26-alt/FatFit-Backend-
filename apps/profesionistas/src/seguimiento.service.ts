import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ClienteServicios, NombreServicio } from '@app/comun';
import type { UsuarioToken } from '@app/comun';
import { adherencia, cambioDePeso, estadoSeguimiento, Permisos, ultimaDe } from './motor/seguimiento';
import { ElegirProfesionistaDto, PermisosDto, RecomendarDto } from './profesionistas.dto';
import { Acceso, AccionAcceso, Asignacion, MensajeSeguimiento } from './profesionistas.entity';
import { ProfesionistasService } from './profesionistas.service';

// Lo que devuelven las rutas internas de los otros servicios.
type Salud = {
  perfil: { edad: number | null; objetivo: string | null };
  calculo: { meta: number; minimoSeguro: number; imc: number; clasificacion: string } | null;
  mediciones: { fecha: string; pesoKg: number }[];
  ultimaActividad: string | null;
};
type Comidas = { promedioKcal: number; diasConExceso: number; mayorAporte: string | null; ultimaActividad: string | null };
type Rutina = { rutina: { nombre: string; sesionesCompletadas: number; sesionesProgramadas: number; ejercicios: string[] } | null; ultimaActividad: string | null };
type PlanUsuario = { plan: string; incluyeProfesionista: boolean; desde: string | null };
type Recomendacion = { id: string; tema: string; texto: string; firma: unknown; creadoEn: string };

const permisosDe = (a: Asignacion): Permisos => ({ mediciones: a.permisoMediciones, comidas: a.permisoComidas, rutinas: a.permisoRutinas, fotos: a.permisoFotos });
const aColumnas = (p: PermisosDto) =>
  Object.fromEntries(
    Object.entries({ permisoMediciones: p.mediciones, permisoComidas: p.comidas, permisoRutinas: p.rutinas, permisoFotos: p.fotos }).filter(([, v]) => v !== undefined),
  ) as Partial<Asignacion>;

/**
 * Seguimiento profesional: quién sigue a quién, qué autorizó ver cada usuario,
 * mensajes y bitácora. Los datos de salud no viven aquí: se piden a salud,
 * nutrición y entrenamiento solo para lo que el usuario autorizó.
 */
@Injectable()
export class SeguimientoService {
  private readonly log = new Logger('Seguimiento');

  constructor(
    @InjectRepository(Asignacion) private readonly asignaciones: Repository<Asignacion>,
    @InjectRepository(MensajeSeguimiento) private readonly mensajes: Repository<MensajeSeguimiento>,
    @InjectRepository(Acceso) private readonly accesos: Repository<Acceso>,
    private readonly db: DataSource,
    private readonly servicios: ClienteServicios,
    private readonly profesionistas: ProfesionistasService,
  ) {}

  /** Datos de un usuario en otro servicio; null si ese servicio no tiene nada de él. */
  private deUsuario<T>(servicio: NombreServicio, usuarioId: string, ruta: string) {
    return this.servicios.intentar<T>(servicio, `/interno/usuarios/${usuarioId}/${ruta}`, { interno: true });
  }

  private plan(usuarioId: string) {
    return this.servicios.pedir<PlanUsuario>('fati', `/interno/usuarios/${usuarioId}/plan`, { interno: true });
  }

  /** Solo se pide a cada servicio lo que el usuario autorizó. El perfil básico (edad, objetivo) siempre se comparte. */
  private async datos(a: Asignacion) {
    const salud = await this.deUsuario<Salud>('salud', a.usuarioId, 'resumen');
    const [comidas, rutina] = await Promise.all([
      a.permisoComidas ? this.deUsuario<Comidas>('nutricion', a.usuarioId, `resumen-semana?meta=${salud?.calculo?.meta ?? ''}`) : null,
      a.permisoRutinas ? this.deUsuario<Rutina>('entrenamiento', a.usuarioId, 'resumen-semana') : null,
    ]);
    return { salud, comidas, rutina };
  }

  /**
   * Todo acceso de un profesionista a un usuario pasa por aquí: tiene que estar
   * verificado, tener la asignación activa y el usuario seguir en un plan con seguimiento.
   */
  private async acceso(profesionistaId: string, usuarioId: string) {
    const perfil = await this.profesionistas.aprobado(profesionistaId);
    const a = await this.asignaciones.findOneBy({ profesionistaId, usuarioId, activa: true });
    if (!a) throw new NotFoundException('Ese usuario no está asignado a ti.');
    const plan = await this.plan(usuarioId);
    if (!plan.incluyeProfesionista) throw new ForbiddenException('Este usuario ya no tiene un plan con seguimiento profesional.');
    return { a, plan, perfil };
  }

  private async registrar(profesionistaId: string, usuarioId: string, accion: AccionAcceso) {
    await this.accesos.insert({ profesionistaId, usuarioId, accion });
  }

  private async sinLeer(asignacionIds: string[], de: MensajeSeguimiento['de']) {
    if (!asignacionIds.length) return new Map<string, number>();
    const filas: { id: string; n: number }[] = await this.db.query(
      `SELECT asignacion_id AS id, count(*)::int AS n FROM profesionistas.mensajes WHERE asignacion_id = ANY($1::uuid[]) AND de = $2 AND NOT leido GROUP BY asignacion_id`,
      [asignacionIds, de],
    );
    return new Map(filas.map((f) => [f.id, f.n]));
  }

  // ---------- Profesionista: mis usuarios ----------

  async listar(profesionistaId: string) {
    // Sin verificación no hay usuarios; la pantalla muestra el aviso de «en revisión».
    if (!(await this.profesionistas.estaAprobado(profesionistaId))) return [];
    const asignaciones = await this.asignaciones.find({ where: { profesionistaId, activa: true }, order: { creadoEn: 'ASC' } });
    if (!asignaciones.length) return [];
    const [cuentas, sinLeer] = await Promise.all([
      this.profesionistas.cuentas(asignaciones.map((a) => a.usuarioId)),
      this.sinLeer(asignaciones.map((a) => a.id), 'usuario'),
    ]);
    const filas = await Promise.all(
      asignaciones.map(async (a) => {
        const cuenta = cuentas.get(a.usuarioId);
        if (!cuenta || !(await this.plan(a.usuarioId)).incluyeProfesionista) return null;
        const { salud, comidas, rutina } = await this.datos(a);
        const permisos = permisosDe(a);
        const cumplimiento = rutina?.rutina ? adherencia(rutina.rutina.sesionesCompletadas, rutina.rutina.sesionesProgramadas) : null;
        const ultimaActividad = ultimaDe([permisos.mediciones ? salud?.ultimaActividad : null, comidas?.ultimaActividad, rutina?.ultimaActividad]);
        return {
          asignacionId: a.id,
          usuarioId: a.usuarioId,
          nombre: cuenta.nombre,
          objetivo: salud?.perfil.objetivo ?? null,
          cambioPesoKg: permisos.mediciones && salud ? cambioDePeso(salud.mediciones) : null,
          adherencia7dias: cumplimiento ?? 0,
          ultimaActividad,
          permisos,
          estado: estadoSeguimiento({ ultimaActividad, adherencia: cumplimiento, diasConExceso: comidas?.diasConExceso ?? null }),
          mensajesSinLeer: sinLeer.get(a.id) ?? 0,
        };
      }),
    );
    return filas.filter((f) => f !== null);
  }

  /** Historial autorizado de un usuario. Cada consulta queda en la bitácora de accesos. */
  async detalle(profesionistaId: string, usuarioId: string) {
    const { a, plan } = await this.acceso(profesionistaId, usuarioId);
    const [cuentas, { salud, comidas, rutina }, recomendaciones] = await Promise.all([
      this.profesionistas.cuentas([usuarioId]),
      this.datos(a),
      this.deUsuario<Recomendacion[]>('salud', usuarioId, `recomendaciones?autorId=${profesionistaId}`),
    ]);
    const cuenta = cuentas.get(usuarioId);
    if (!cuenta) throw new NotFoundException('La cuenta de ese usuario ya no existe.');
    await this.registrar(profesionistaId, usuarioId, 'ver_detalle');

    const permisos = permisosDe(a);
    const c = salud?.calculo;
    return {
      usuario: { id: usuarioId, nombre: cuenta.nombre, edad: salud?.perfil.edad ?? null, objetivo: salud?.perfil.objetivo ?? null, proDesde: plan.desde ?? a.creadoEn },
      permisos,
      // Lo que el usuario no autorizó ni siquiera se incluye en la respuesta.
      ...(permisos.mediciones
        ? { mediciones: salud?.mediciones ?? [], ...(c ? { calculo: { meta: c.meta, minimoSeguro: c.minimoSeguro, imc: c.imc, clasificacion: c.clasificacion } } : {}) }
        : {}),
      ...(permisos.comidas ? { comidas7dias: { promedioKcal: comidas?.promedioKcal ?? 0, diasConExceso: comidas?.diasConExceso ?? 0, mayorAporte: comidas?.mayorAporte ?? null } } : {}),
      ...(permisos.rutinas ? { rutina: rutina?.rutina ?? { nombre: 'Aún no tiene una rutina', sesionesCompletadas: 0, sesionesProgramadas: 0, ejercicios: [] } } : {}),
      recomendaciones: recomendaciones ?? [],
    };
  }

  /** El profesionista fija la meta diaria. Salud la rechaza si baja del mínimo seguro. */
  async ajustarMeta(profesionistaId: string, usuarioId: string, meta: number) {
    const { a } = await this.acceso(profesionistaId, usuarioId);
    if (!a.permisoMediciones) throw new ForbiddenException('El usuario no te compartió sus mediciones, así que no puedes ajustar su meta.');
    const r = await this.servicios.pedir<{ meta: number }>('salud', `/interno/usuarios/${usuarioId}/meta`, { interno: true, metodo: 'PUT', cuerpo: { meta, profesionistaId } });
    await this.registrar(profesionistaId, usuarioId, 'ajustar_meta');
    return r;
  }

  /** Recomendación firmada. Se guarda en salud: el usuario la ve primero y Fati la respeta. */
  async recomendar(profesionista: UsuarioToken, usuarioId: string, dto: RecomendarDto) {
    const { perfil } = await this.acceso(profesionista.id, usuarioId);
    const firma = { nombre: profesionista.nombre, especialidad: perfil.especialidad, cedula: perfil.cedula };
    const r = await this.servicios.pedir<Recomendacion>('salud', `/interno/usuarios/${usuarioId}/recomendaciones`, {
      interno: true,
      metodo: 'POST',
      cuerpo: { ...dto, autorId: profesionista.id, firma },
    });
    await this.registrar(profesionista.id, usuarioId, 'recomendar');
    return r;
  }

  // ---------- Mensajes (los dos lados de la conversación) ----------

  private aMensaje(m: MensajeSeguimiento) {
    return { id: m.id, de: m.de, texto: m.texto, leido: m.leido, creadoEn: m.creadoEn };
  }

  /** Al abrir la conversación quedan leídos los mensajes de la otra persona. */
  private async conversacion(asignacionId: string, lee: MensajeSeguimiento['de']) {
    await this.mensajes.update({ asignacionId, de: lee === 'usuario' ? 'profesionista' : 'usuario', leido: false }, { leido: true });
    return (await this.mensajes.find({ where: { asignacionId }, order: { creadoEn: 'ASC' }, take: 500 })).map((m) => this.aMensaje(m));
  }

  private async escribir(asignacionId: string, de: MensajeSeguimiento['de'], texto: string) {
    return this.aMensaje(await this.mensajes.save(this.mensajes.create({ asignacionId, de, texto, leido: false })));
  }

  async mensajesCon(profesionistaId: string, usuarioId: string) {
    return this.conversacion((await this.acceso(profesionistaId, usuarioId)).a.id, 'profesionista');
  }

  async enviarA(profesionistaId: string, usuarioId: string, texto: string) {
    return this.escribir((await this.acceso(profesionistaId, usuarioId)).a.id, 'profesionista', texto);
  }

  // ---------- Usuario: mi profesionista ----------

  disponibles() {
    return this.profesionistas.verificados();
  }

  private miAsignacion(usuarioId: string) {
    return this.asignaciones.findOneBy({ usuarioId, activa: true });
  }

  private async miAsignacionOError(usuarioId: string) {
    const a = await this.miAsignacion(usuarioId);
    if (!a) throw new NotFoundException('Todavía no eliges a un profesionista.');
    return a;
  }

  async miProfesionista(usuarioId: string) {
    const a = await this.miAsignacion(usuarioId);
    if (!a) return { asignacionId: null, profesionista: null, permisos: null, desde: null, mensajesSinLeer: 0 };
    const [profesionista] = await this.profesionistas.verificados([a.profesionistaId]);
    const sinLeer = await this.sinLeer([a.id], 'profesionista');
    // profesionista es null si dejó de estar verificado: ya no puede ver nada hasta que lo aprueben otra vez.
    return { asignacionId: a.id, profesionista: profesionista ?? null, permisos: permisosDe(a), desde: a.creadoEn, mensajesSinLeer: sinLeer.get(a.id) ?? 0 };
  }

  /** El usuario elige (o cambia) a su profesionista y decide qué le comparte. Solo con un plan que lo incluya. */
  async elegir(usuarioId: string, dto: ElegirProfesionistaDto) {
    if (!(await this.plan(usuarioId)).incluyeProfesionista) throw new ForbiddenException('El seguimiento profesional es parte del plan Pro.');
    if (!(await this.profesionistas.verificados([dto.profesionistaId])).length) throw new NotFoundException('Ese profesionista no está disponible.');
    const permisos = aColumnas(dto.permisos ?? {});
    const actual = await this.miAsignacion(usuarioId);
    if (actual?.profesionistaId === dto.profesionistaId) await this.asignaciones.update(actual.id, permisos);
    else {
      if (actual) await this.terminar(usuarioId);
      // Nada se comparte si el usuario no lo marca.
      await this.asignaciones.insert({ profesionistaId: dto.profesionistaId, usuarioId, permisoMediciones: false, permisoComidas: false, permisoRutinas: false, permisoFotos: false, activa: true, ...permisos });
    }
    return this.miProfesionista(usuarioId);
  }

  async cambiarPermisos(usuarioId: string, dto: PermisosDto) {
    const a = await this.miAsignacionOError(usuarioId);
    const cambios = aColumnas(dto);
    if (Object.keys(cambios).length) await this.asignaciones.update(a.id, cambios);
    return this.miProfesionista(usuarioId);
  }

  /** Termina el seguimiento: el profesionista deja de ver al usuario y la meta vuelve al motor de reglas. */
  async terminar(usuarioId: string) {
    const a = await this.miAsignacionOError(usuarioId);
    await this.asignaciones.update(a.id, { activa: false, terminadoEn: new Date() });
    await this.servicios
      .intentar('salud', `/interno/usuarios/${usuarioId}/meta`, { interno: true, metodo: 'PUT', cuerpo: { meta: null, profesionistaId: a.profesionistaId } })
      .catch((e: Error) => this.log.warn(`No se pudo restablecer la meta de ${usuarioId}: ${e.message}`));
  }

  async misMensajes(usuarioId: string) {
    return this.conversacion((await this.miAsignacionOError(usuarioId)).id, 'usuario');
  }

  async escribirAMiProfesionista(usuarioId: string, texto: string) {
    const a = await this.miAsignacionOError(usuarioId);
    if (!(await this.profesionistas.estaAprobado(a.profesionistaId))) throw new ConflictException('Tu profesionista no está disponible por ahora.');
    return this.escribir(a.id, 'usuario', texto);
  }

  /** Transparencia: quién consultó o modificó mis datos y cuándo. */
  misAccesos(usuarioId: string) {
    return this.accesos.find({ where: { usuarioId }, order: { creadoEn: 'DESC' }, take: 200, select: { id: true, profesionistaId: true, accion: true, creadoEn: true } });
  }

  // ---------- Administración ----------

  bitacora(filtro: { usuarioId?: string; profesionistaId?: string }) {
    const donde = Object.fromEntries(Object.entries(filtro).filter(([, v]) => v));
    return this.accesos.find({ where: donde, order: { creadoEn: 'DESC' }, take: 300 });
  }
}
