import { Column, CreateDateColumn, Entity, PrimaryColumn, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { cifrado } from '@app/comun';
import type { Condicion, NivelActividad, Objetivo, Sexo } from './motor/calculos';

export type Lugar = 'casa' | 'casaEquipo' | 'gimnasio' | 'parque';
export const LUGARES: Lugar[] = ['casa', 'casaEquipo', 'gimnasio', 'parque'];

const numero = { transformer: cifrado.numero };
const texto = { transformer: cifrado.texto };
const json = { transformer: cifrado.json };

/** Los datos de salud se guardan cifrados (columnas `text` con AES-256-GCM); los rangos válidos los aplican los DTO. */
@Entity('perfiles_salud')
export class PerfilSalud {
  @PrimaryColumn('uuid') usuarioId: string;
  @Column('text', { nullable: true, ...numero }) edad: number | null;
  @Column('text', { nullable: true, ...texto }) sexo: Sexo | null;
  @Column('text', { nullable: true, ...numero }) alturaCm: number | null;
  @Column('text', { nullable: true, ...numero }) pesoInicialKg: number | null;
  @Column('text', { nullable: true, ...texto }) nivelActividad: NivelActividad | null;
  @Column('text', { nullable: true, ...texto }) objetivo: Objetivo | null;
  @Column('text') lugar: Lugar;
  @Column('smallint') minutos: number;
  @Column('text', json) condiciones: Condicion[];
  @Column('text', texto) condicionOtra: string;
  @Column('text', json) alimentos: string[];
  @Column('text', texto) alimentoOtro: string;
  /** Meta diaria que fijó el profesionista asignado; null = la calcula el motor de reglas. */
  @Column('text', { nullable: true, ...numero }) metaProfesional: number | null;
  @Column('uuid', { nullable: true }) metaProfesionalPor: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) creadoEn: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) actualizadoEn: Date;
}

@Entity('mediciones')
export class Medicion {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') usuarioId: string;
  @Column('date') fecha: string;
  @Column('text', numero) pesoKg: number;
  @CreateDateColumn({ type: 'timestamptz' }) creadoEn: Date;
}

export type OrigenRecomendacion = 'reglas' | 'fati' | 'profesionista';
/** Quién firma una recomendación de profesionista. Es una copia: no cambia si el profesionista edita su perfil. */
export type Firma = { nombre: string; especialidad: string; cedula: string };

@Entity('recomendaciones')
export class Recomendacion {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') usuarioId: string;
  @Column('text') origen: OrigenRecomendacion;
  /** Reglas: 'consulta_medica'. Profesionista: el tema (alimentacion | ejercicio | habitos). */
  @Column('text') tipo: string;
  @Column('text', texto) texto: string;
  @Column('boolean') vigente: boolean;
  @Column('uuid', { nullable: true }) autorId: string | null;
  @Column('text', { nullable: true, ...json }) firma: Firma | null;
  @CreateDateColumn({ type: 'timestamptz' }) creadoEn: Date;
}

/** Tablas y columnas cifradas de este servicio (ver cifrarPendientes en @app/comun). */
export const CIFRADAS = [
  {
    tabla: 'salud.perfiles_salud',
    id: 'usuario_id',
    columnas: ['edad', 'sexo', 'altura_cm', 'peso_inicial_kg', 'nivel_actividad', 'objetivo', 'condiciones', 'condicion_otra', 'alimentos', 'alimento_otro', 'meta_profesional'],
  },
  { tabla: 'salud.mediciones', id: 'id', columnas: ['peso_kg'] },
  { tabla: 'salud.recomendaciones', id: 'id', columnas: ['texto', 'firma'] },
];
