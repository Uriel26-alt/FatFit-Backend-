import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { cifrarPendientes, ClienteServicios } from '@app/comun';
import type { Rol, UsuarioToken } from '@app/comun';
import { MAXIMO_DOCUMENTOS, nombreSeguro, TAMANO_MAXIMO, tipoDeArchivo } from './motor/documentos';
import { GuardarPerfilDto, RevisarSolicitudDto } from './profesionistas.dto';
import { CIFRADAS, Documento, EstadoVerificacion, PerfilProfesional, TipoDocumento } from './profesionistas.entity';

export type Cuenta = { id: string; nombre: string; correo: string; rol: Rol; activo: boolean };
export type Archivo = { originalname: string; size: number; buffer: Buffer };

/** Perfil profesional, documentos y verificación por el administrador. */
@Injectable()
export class ProfesionistasService implements OnApplicationBootstrap {
  constructor(
    @InjectRepository(PerfilProfesional) private readonly perfiles: Repository<PerfilProfesional>,
    @InjectRepository(Documento) private readonly documentos: Repository<Documento>,
    private readonly db: DataSource,
    private readonly servicios: ClienteServicios,
  ) {}

  async onApplicationBootstrap() {
    await cifrarPendientes(this.db, CIFRADAS);
  }

  /** Nombre y correo de las cuentas (servicio de auth), por id. */
  async cuentas(ids: string[]) {
    const mapa = new Map<string, Cuenta>();
    const unicos = [...new Set(ids)];
    for (let i = 0; i < unicos.length; i += 100) {
      const lote = await this.servicios.pedir<Cuenta[]>('auth', `/interno/usuarios?ids=${unicos.slice(i, i + 100).join(',')}`, { interno: true });
      for (const c of lote) mapa.set(c.id, c);
    }
    return mapa;
  }

  // ---------- Mi perfil profesional ----------

  private aDocumento(d: Documento) {
    return { id: d.id, tipo: d.tipo, nombreArchivo: d.nombreArchivo, subidoEn: d.subidoEn };
  }

  private aPerfil(p: PerfilProfesional | null, documentos: Documento[]) {
    return {
      especialidad: p?.especialidad ?? null,
      cedula: p?.cedula ?? '',
      descripcion: p?.descripcion ?? '',
      estado: p?.estado ?? ('pendiente' as EstadoVerificacion),
      motivoRechazo: p?.motivoRechazo ?? null,
      documentos: documentos.map((d) => this.aDocumento(d)),
    };
  }

  private documentosDe(profesionistaId: string) {
    return this.documentos.find({ where: { profesionistaId }, order: { subidoEn: 'ASC' } });
  }

  async perfil(usuarioId: string) {
    const [p, documentos] = await Promise.all([this.perfiles.findOneBy({ usuarioId }), this.documentosDe(usuarioId)]);
    return this.aPerfil(p, documentos);
  }

  /** La solicitud vuelve a revisión: el administrador tiene que verla otra vez. */
  private aRevision(p: PerfilProfesional) {
    p.estado = 'pendiente';
    p.motivoRechazo = null;
    p.revisadoPor = null;
    p.revisadoEn = null;
  }

  async guardar(usuarioId: string, dto: GuardarPerfilDto) {
    const actual = await this.perfiles.findOneBy({ usuarioId });
    const p = actual ?? this.perfiles.create({ usuarioId, estado: 'pendiente', cedula: '', descripcion: '' });
    const cambioLoVerificado = p.especialidad !== dto.especialidad || p.cedula !== dto.cedula;
    Object.assign(p, dto);
    // Un rechazo corregido se vuelve a enviar; y si alguien ya aprobado cambia su
    // cédula o especialidad, lo aprobado ya no corresponde a lo que dice su perfil.
    if (actual && (actual.estado === 'rechazado' || (actual.estado === 'aprobado' && cambioLoVerificado))) this.aRevision(p);
    await this.perfiles.save(p);
    return this.perfil(usuarioId);
  }

  async subirDocumento(usuarioId: string, tipo: TipoDocumento, archivo?: Archivo) {
    if (!archivo?.buffer?.length) throw new BadRequestException('Adjunta el archivo en el campo «archivo».');
    if (archivo.size > TAMANO_MAXIMO) throw new BadRequestException('El archivo pesa más de 5 MB. Sube una versión más ligera.');
    const tipoMime = tipoDeArchivo(archivo.buffer);
    if (!tipoMime) throw new BadRequestException('Sube tu documento como PDF o como imagen (JPG o PNG).');

    const p = await this.perfiles.findOneBy({ usuarioId });
    if (!p) throw new ConflictException('Primero guarda tu especialidad y tu número de cédula.');
    if ((await this.documentos.countBy({ profesionistaId: usuarioId })) >= MAXIMO_DOCUMENTOS) {
      throw new ConflictException(`Ya tienes ${MAXIMO_DOCUMENTOS} documentos. Borra alguno antes de subir otro.`);
    }
    const d = await this.documentos.save(
      this.documentos.create({ profesionistaId: usuarioId, tipo, nombreArchivo: nombreSeguro(archivo.originalname), tipoMime, tamano: archivo.size, contenido: archivo.buffer }),
    );
    // Un documento nuevo después de un rechazo es una nueva solicitud.
    if (p.estado === 'rechazado') {
      this.aRevision(p);
      await this.perfiles.save(p);
    }
    return this.aDocumento(d);
  }

  /** Solo se puede borrar un documento mientras la solicitud no esté aprobada: es la evidencia de la verificación. */
  async borrarDocumento(usuarioId: string, id: string) {
    const p = await this.perfiles.findOneBy({ usuarioId });
    if (p?.estado === 'aprobado') throw new ConflictException('Tu perfil ya está verificado con ese documento; no se puede borrar.');
    const r = await this.documentos.delete({ id, profesionistaId: usuarioId });
    if (!r.affected) throw new NotFoundException('No encontramos ese documento.');
  }

  /** El archivo descifrado. Solo para su dueño o un administrador. */
  async descargar(actor: UsuarioToken, id: string) {
    const d = await this.documentos.createQueryBuilder('d').addSelect('d.contenido').where('d.id = :id', { id }).getOne();
    if (!d || (actor.rol !== 'admin' && d.profesionistaId !== actor.id)) throw new NotFoundException('No encontramos ese documento.');
    return d;
  }

  /** Perfil verificado, o 403 si todavía no lo aprueba un administrador. */
  async aprobado(usuarioId: string) {
    const p = await this.perfiles.findOneBy({ usuarioId });
    if (p?.estado !== 'aprobado') throw new ForbiddenException('Tu perfil profesional todavía no está verificado.');
    return p;
  }

  async estaAprobado(usuarioId: string) {
    return this.perfiles.existsBy({ usuarioId, estado: 'aprobado' });
  }

  /** Profesionistas verificados con cuenta activa, para que el usuario elija. */
  async verificados(ids?: string[]) {
    const perfiles = await this.perfiles.find({ where: { estado: 'aprobado' }, order: { creadoEn: 'ASC' } });
    const elegidos = ids ? perfiles.filter((p) => ids.includes(p.usuarioId)) : perfiles;
    const cuentas = await this.cuentas(elegidos.map((p) => p.usuarioId));
    return elegidos
      .filter((p) => cuentas.get(p.usuarioId)?.activo && cuentas.get(p.usuarioId)?.rol === 'profesionista')
      .map((p) => ({ id: p.usuarioId, nombre: cuentas.get(p.usuarioId)!.nombre, especialidad: p.especialidad, cedula: p.cedula, descripcion: p.descripcion }));
  }

  // ---------- Verificación (admin) ----------

  async solicitudes(estado?: EstadoVerificacion) {
    const perfiles = await this.perfiles.find({ where: estado ? { estado } : {}, order: { creadoEn: 'DESC' }, take: 300 });
    const [cuentas, documentos] = await Promise.all([
      this.cuentas(perfiles.map((p) => p.usuarioId)),
      perfiles.length ? this.documentos.createQueryBuilder('d').where('d.profesionistaId IN (:...ids)', { ids: perfiles.map((p) => p.usuarioId) }).orderBy('d.subidoEn').getMany() : [],
    ]);
    return perfiles.map((p) => this.aSolicitud(p, cuentas.get(p.usuarioId), documentos.filter((d) => d.profesionistaId === p.usuarioId)));
  }

  private aSolicitud(p: PerfilProfesional, cuenta: Cuenta | undefined, documentos: Documento[]) {
    return {
      usuarioId: p.usuarioId,
      nombre: cuenta?.nombre ?? '',
      correo: cuenta?.correo ?? '',
      activo: cuenta?.activo ?? false,
      ...this.aPerfil(p, documentos),
      solicitadoEn: p.creadoEn,
      revisadoEn: p.revisadoEn,
    };
  }

  async revisar(adminId: string, usuarioId: string, dto: RevisarSolicitudDto) {
    const p = await this.perfiles.findOneBy({ usuarioId });
    if (!p) throw new NotFoundException('Esa cuenta no ha enviado su perfil profesional.');
    const documentos = await this.documentosDe(usuarioId);
    if (dto.estado === 'aprobado') {
      if (!p.especialidad || !p.cedula) throw new ConflictException('Al perfil le falta la especialidad o la cédula.');
      if (!documentos.length) throw new ConflictException('No se puede aprobar sin un documento que revisar.');
    }
    p.estado = dto.estado;
    p.motivoRechazo = dto.estado === 'rechazado' ? dto.motivo! : null;
    p.revisadoPor = adminId;
    p.revisadoEn = new Date();
    await this.perfiles.save(p);
    return this.aSolicitud(p, (await this.cuentas([usuarioId])).get(usuarioId), documentos);
  }

  /** Borrado total al eliminar la cuenta, sea de un usuario o de un profesionista. */
  async borrarTodo(usuarioId: string) {
    await this.db.transaction(async (tx) => {
      // Los mensajes caen en cascada con la asignación y los documentos con el perfil.
      await tx.query(`DELETE FROM profesionistas.asignaciones WHERE usuario_id = $1 OR profesionista_id = $1`, [usuarioId]);
      await tx.query(`DELETE FROM profesionistas.accesos WHERE usuario_id = $1 OR profesionista_id = $1`, [usuarioId]);
      await tx.query(`DELETE FROM profesionistas.perfiles WHERE usuario_id = $1`, [usuarioId]);
    });
  }
}
