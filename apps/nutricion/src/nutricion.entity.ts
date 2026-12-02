import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { cifrado, numerico } from '@app/comun';

export type TiempoComida = 'desayuno' | 'comida' | 'cena' | 'colacion';
export const TIEMPOS: TiempoComida[] = ['desayuno', 'comida', 'cena', 'colacion'];
export type OrigenAlimento = 'local' | 'openfoodfacts' | 'usda';

const num = { transformer: numerico };

@Entity('alimentos')
export class Alimento {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('text') nombre: string;
  @Column('text', { nullable: true }) marca: string | null;
  @Column('text', { nullable: true }) codigoBarras: string | null;
  @Column('text') origen: OrigenAlimento;
  @Column('text') categoria: string;
  @Column('text') porcion: string;
  @Column('numeric', num) kcal: number;
  @Column('numeric', num) proteinaG: number;
  @Column('numeric', num) carbosG: number;
  @Column('numeric', num) grasaG: number;
  @Column('uuid', { nullable: true }) sustitutoId: string | null;
  @Column('boolean') activo: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) creadoEn: Date;
}

const cnum = { transformer: cifrado.numero };
const ctexto = { transformer: cifrado.texto };

/** Lo que come cada persona se guarda cifrado; solo quedan a la vista el día y el tiempo de comida. */
@Entity('registros_comida')
export class RegistroComida {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') usuarioId: string;
  @Column('date') fecha: string;
  @Column('text') tiempo: TiempoComida;
  @Column('text', { nullable: true, ...ctexto }) alimentoId: string | null;
  @Column('text', cnum) cantidad: number;
  @Column('text', ctexto) nombre: string;
  @Column('text', ctexto) porcion: string;
  @Column('text', cnum) kcal: number;
  @Column('text', cnum) proteinaG: number;
  @Column('text', cnum) carbosG: number;
  @Column('text', cnum) grasaG: number;
  @CreateDateColumn({ type: 'timestamptz' }) creadoEn: Date;
}

/** Tablas y columnas cifradas de este servicio (ver cifrarPendientes en @app/comun). */
export const CIFRADAS = [
  { tabla: 'nutricion.registros_comida', id: 'id', columnas: ['alimento_id', 'cantidad', 'nombre', 'porcion', 'kcal', 'proteina_g', 'carbos_g', 'grasa_g'] },
];
