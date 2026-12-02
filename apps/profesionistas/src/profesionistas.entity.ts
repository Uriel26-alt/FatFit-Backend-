import { Column, CreateDateColumn, Entity, PrimaryColumn, PrimaryGeneratedColumn, UpdateDateColumn, ValueTransformer } from 'typeorm';
import { cifrado, cifrarBytes, descifrarBytes } from '@app/comun';

export type Especialidad = 'medico' | 'nutriologo' | 'fisioterapeuta' | 'entrenador';
export const ESPECIALIDADES: Especialidad[] = ['medico', 'nutriologo', 'fisioterapeuta', 'entrenador'];
export type EstadoVerificacion = 'pendiente' | 'aprobado' | 'rechazado';
export const ESTADOS: EstadoVerificacion[] = ['pendiente', 'aprobado', 'rechazado'];
export type TipoDocumento = 'cedula' | 'certificacion';
export const TIPOS_DOCUMENTO: TipoDocumento[] = ['cedula', 'certificacion'];

/** Los archivos se guardan cifrados en la base (bytea). */
const archivoCifrado: ValueTransformer = {
  to: (v: Buffer | undefined) => (v ? cifrarBytes(v) : v),
  from: (v: Buffer | null) => (v ? descifrarBytes(v) : v),
};

@Entity('perfiles')
export class PerfilProfesional {
  /** El id de la cuenta (auth.usuarios) con rol profesionista. */
  @PrimaryColumn('uuid') usuarioId: string;
  @Column('text', { nullable: true }) especialidad: Especialidad | null;
  @Column('text', { transformer: cifrado.texto }) cedula: string;
  @Column('text') descripcion: string;
  @Column('text') estado: EstadoVerificacion;
  @Column('text', { nullable: true }) motivoRechazo: string | null;
  @Column('uuid', { nullable: true }) revisadoPor: string | null;
  @Column('timestamptz', { nullable: true }) revisadoEn: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) creadoEn: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) actualizadoEn: Date;
}

@Entity('documentos')
export class Documento {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') profesionistaId: string;
  @Column('text') tipo: TipoDocumento;
  @Column('text') nombreArchivo: string;
  @Column('text') tipoMime: string;
  @Column('integer') tamano: number;
  /** No se carga en los listados: solo al descargar el documento. */
  @Column('bytea', { select: false, transformer: archivoCifrado }) contenido: Buffer;
  @CreateDateColumn({ type: 'timestamptz' }) subidoEn: Date;
}

/** Un usuario del plan Pro con su profesionista y lo que le autorizó ver. */
@Entity('asignaciones')
export class Asignacion {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') profesionistaId: string;
  @Column('uuid') usuarioId: string;
  @Column('boolean') permisoMediciones: boolean;
  @Column('boolean') permisoComidas: boolean;
  @Column('boolean') permisoRutinas: boolean;
  @Column('boolean') permisoFotos: boolean;
  @Column('boolean') activa: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) creadoEn: Date;
  @Column('timestamptz', { nullable: true }) terminadoEn: Date | null;
}

@Entity('mensajes')
export class MensajeSeguimiento {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') asignacionId: string;
  @Column('text') de: 'usuario' | 'profesionista';
  @Column('text', { transformer: cifrado.texto }) texto: string;
  /** Si ya lo vio quien lo recibe. */
  @Column('boolean') leido: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) creadoEn: Date;
}

export type AccionAcceso = 'ver_detalle' | 'ajustar_meta' | 'recomendar';

/** Bitácora: cada vez que un profesionista consulta o modifica datos de un usuario. */
@Entity('accesos')
export class Acceso {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') profesionistaId: string;
  @Column('uuid') usuarioId: string;
  @Column('text') accion: AccionAcceso;
  @CreateDateColumn({ type: 'timestamptz' }) creadoEn: Date;
}

/** Tablas y columnas cifradas de este servicio (ver cifrarPendientes en @app/comun). */
export const CIFRADAS = [
  { tabla: 'profesionistas.perfiles', id: 'usuario_id', columnas: ['cedula'] },
  { tabla: 'profesionistas.mensajes', id: 'id', columnas: ['texto'] },
];
