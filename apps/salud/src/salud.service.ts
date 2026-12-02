import { BadRequestException, ConflictException, Injectable, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { cifrarPendientes, hoy } from '@app/comun';
import { PerfilFisico, resumen } from './motor/calculos';
import { ActualizarPerfilDto, RecomendarDto } from './salud.dto';
import { CIFRADAS, Medicion, PerfilSalud, Recomendacion } from './salud.entity';

const TEXTO_CONSULTA_MEDICA =
  'Por lo que nos contaste en tu perfil, te recomendamos consultar a un profesional de la salud antes de cambiar tu alimentación o tu ejercicio. ' +
  'FatFit te acompaña, pero no sustituye una valoración médica.';

@Injectable()
export class SaludService implements OnApplicationBootstrap {
  constructor(
    @InjectRepository(PerfilSalud) private readonly perfiles: Repository<PerfilSalud>,
    @InjectRepository(Medicion) private readonly mediciones: Repository<Medicion>,
    @InjectRepository(Recomendacion) private readonly recomendaciones: Repository<Recomendacion>,
    private readonly db: DataSource,
  ) {}

  async onApplicationBootstrap() {
    await cifrarPendientes(this.db, CIFRADAS);
  }

  /** Perfil con la forma que usa el front. Si el usuario aún no contesta nada, devuelve el perfil vacío. */
  async perfil(usuarioId: string) {
    return this.aPerfil(await this.perfiles.findOneBy({ usuarioId }));
  }

  private aPerfil(p: PerfilSalud | null) {
    const perfil = {
      edad: p?.edad ?? null,
      sexo: p?.sexo ?? null,
      alturaCm: p?.alturaCm ?? null,
      pesoInicialKg: p?.pesoInicialKg ?? null,
      nivelActividad: p?.nivelActividad ?? null,
      objetivo: p?.objetivo ?? null,
      lugar: p?.lugar ?? ('casa' as const),
      minutos: p?.minutos ?? 30,
      condiciones: [...(p?.condiciones ?? [])].sort(),
      condicionOtra: p?.condicionOtra ?? '',
      alimentos: p?.alimentos ?? [],
      alimentoOtro: p?.alimentoOtro ?? '',
    };
    // Completo = todo lo que el motor necesita para calcular.
    const completo = [perfil.edad, perfil.sexo, perfil.alturaCm, perfil.pesoInicialKg, perfil.nivelActividad, perfil.objetivo].every((v) => v !== null);
    return { ...perfil, completo };
  }

  async actualizarPerfil(usuarioId: string, dto: ActualizarPerfilDto) {
    await this.db.transaction(async (tx) => {
      // Solo se tocan los campos que sí llegaron en la petición.
      const enviados = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined));
      const actual = await tx.findOneBy(PerfilSalud, { usuarioId });
      const p = Object.assign(actual ?? tx.create(PerfilSalud, { usuarioId, condiciones: [], condicionOtra: '', alimentos: [], alimentoOtro: '' }), enviados);
      // El embarazo solo aplica a mujeres: si cambia el sexo, se retira.
      if (p.sexo === 'hombre') p.condiciones = p.condiciones.filter((c) => c !== 'embarazo');
      await tx.save(PerfilSalud, p);

      // El peso inicial abre el historial de mediciones.
      if (p.pesoInicialKg !== null && p.pesoInicialKg !== undefined && !(await tx.existsBy(Medicion, { usuarioId }))) {
        await tx.insert(Medicion, { usuarioId, fecha: hoy(), pesoKg: p.pesoInicialKg });
      }
    });
    await this.sincronizarRecomendaciones(usuarioId);
    return this.perfil(usuarioId);
  }

  /** Perfil + peso actual + cálculo base (null mientras el perfil esté incompleto). Lo consumen los demás servicios. */
  async resumen(usuarioId: string) {
    const p = await this.perfiles.findOneBy({ usuarioId });
    const perfil = this.aPerfil(p);
    const ultima = await this.mediciones.findOne({ where: { usuarioId }, order: { fecha: 'DESC' } });
    const pesoActual = ultima?.pesoKg ?? perfil.pesoInicialKg;
    if (!perfil.completo || pesoActual === null) return { perfil, pesoActual, calculo: null };
    const fisico: PerfilFisico = {
      edad: perfil.edad!,
      sexo: perfil.sexo!,
      alturaCm: perfil.alturaCm!,
      pesoKg: pesoActual,
      nivelActividad: perfil.nivelActividad!,
      objetivo: perfil.objetivo!,
      condiciones: perfil.condiciones,
    };
    return { perfil, pesoActual, calculo: resumen(fisico, p?.metaProfesional ?? null) };
  }

  async calculo(usuarioId: string) {
    const { calculo } = await this.resumen(usuarioId);
    if (!calculo) throw new ConflictException('Completa tu perfil (edad, sexo, altura, peso, actividad y objetivo) para calcular tu plan.');
    return calculo;
  }

  // ---------- Mediciones ----------

  listarMediciones(usuarioId: string) {
    return this.mediciones.find({ where: { usuarioId }, order: { fecha: 'ASC' }, select: { id: true, fecha: true, pesoKg: true } });
  }

  /** Un registro por día: si ya hay uno de esa fecha, se reemplaza. Las metas se recalculan con el nuevo peso. */
  async registrarPeso(usuarioId: string, pesoKg: number, fecha = hoy()) {
    if (fecha > hoy()) throw new BadRequestException('La fecha no puede ser futura.');
    if (!(await this.perfiles.existsBy({ usuarioId }))) throw new ConflictException('Primero contesta tu perfil inicial.');
    await this.mediciones.upsert({ usuarioId, fecha, pesoKg }, ['usuarioId', 'fecha']);
    await this.sincronizarRecomendaciones(usuarioId);
    return { mediciones: await this.listarMediciones(usuarioId), ...(await this.resumen(usuarioId)) };
  }

  async borrarMedicion(usuarioId: string, id: string) {
    const r = await this.mediciones.delete({ id, usuarioId });
    if (!r.affected) throw new NotFoundException('No encontramos esa medición.');
    await this.sincronizarRecomendaciones(usuarioId);
  }

  // ---------- Recomendaciones ----------

  /** Las del profesionista van primero: tienen prioridad sobre las automáticas y las de Fati. */
  async listarRecomendaciones(usuarioId: string) {
    const lista = await this.recomendaciones.find({ where: { usuarioId, vigente: true }, order: { creadoEn: 'DESC' } });
    const prioridad = { profesionista: 0, reglas: 1, fati: 2 };
    return lista
      .sort((a, b) => prioridad[a.origen] - prioridad[b.origen])
      .map(({ id, origen, tipo, texto, firma, creadoEn }) => ({ id, origen, tipo, texto, firma, creadoEn }));
  }

  /** Mantiene al día la recomendación de consulta médica según el cálculo actual. */
  private async sincronizarRecomendaciones(usuarioId: string) {
    const { calculo } = await this.resumen(usuarioId);
    const filtro = { usuarioId, origen: 'reglas' as const, tipo: 'consulta_medica' };
    const existe = await this.recomendaciones.findOneBy(filtro);
    const vigente = calculo?.consultaMedica ?? false;
    if (existe) await this.recomendaciones.update(existe.id, { vigente });
    else if (vigente) await this.recomendaciones.insert({ ...filtro, texto: TEXTO_CONSULTA_MEDICA, vigente: true });
  }

  // ---------- Para el servicio de profesionistas (rutas internas) ----------
  // El servicio de profesionistas ya comprobó la asignación y los permisos del usuario antes de llamar.

  /** Resumen de un usuario con su historial de peso. */
  async resumenInterno(usuarioId: string) {
    const [r, mediciones] = await Promise.all([
      this.resumen(usuarioId),
      this.mediciones.find({ where: { usuarioId }, order: { fecha: 'ASC' } }),
    ]);
    return {
      perfil: { edad: r.perfil.edad, objetivo: r.perfil.objetivo },
      calculo: r.calculo,
      mediciones: mediciones.map(({ fecha, pesoKg }) => ({ fecha, pesoKg })),
      ultimaActividad: mediciones.length ? new Date(Math.max(...mediciones.map((m) => m.creadoEn.getTime()))) : null,
    };
  }

  /** El profesionista ajusta la meta diaria del usuario. `null` devuelve el control al motor de reglas. */
  async ajustarMeta(usuarioId: string, meta: number | null, profesionistaId: string) {
    const { calculo } = await this.resumen(usuarioId);
    if (!calculo) throw new ConflictException('El usuario todavía no completa su perfil, así que no tiene una meta que ajustar.');
    if (meta !== null && meta < calculo.minimoSeguro) {
      throw new BadRequestException(`La meta no puede ser menor al mínimo seguro de ${calculo.minimoSeguro} kcal.`);
    }
    await this.perfiles.update({ usuarioId }, { metaProfesional: meta, metaProfesionalPor: meta === null ? null : profesionistaId });
    return { meta: (await this.calculo(usuarioId)).meta };
  }

  private aRecomendacion(r: Recomendacion) {
    return { id: r.id, tema: r.tipo, texto: r.texto, firma: r.firma, creadoEn: r.creadoEn };
  }

  async recomendar(usuarioId: string, dto: RecomendarDto) {
    if (!(await this.perfiles.existsBy({ usuarioId }))) throw new ConflictException('El usuario todavía no contesta su perfil inicial.');
    const r = await this.recomendaciones.save(
      this.recomendaciones.create({ usuarioId, origen: 'profesionista', tipo: dto.tema, texto: dto.texto, vigente: true, autorId: dto.autorId, firma: dto.firma }),
    );
    return this.aRecomendacion(r);
  }

  async recomendacionesDe(usuarioId: string, autorId: string) {
    const lista = await this.recomendaciones.find({ where: { usuarioId, origen: 'profesionista', autorId }, order: { creadoEn: 'DESC' } });
    return lista.map((r) => this.aRecomendacion(r));
  }

  /** Borrado total de los datos de salud (mediciones y recomendaciones caen en cascada). */
  async borrarTodo(usuarioId: string) {
    await this.perfiles.delete({ usuarioId });
  }
}
