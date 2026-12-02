import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { ESPECIALIDADES, TIPOS_DOCUMENTO } from './profesionistas.entity';
import type { Especialidad, TipoDocumento } from './profesionistas.entity';

const recortar = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export const TEMAS = ['alimentacion', 'ejercicio', 'habitos'] as const;
export type Tema = (typeof TEMAS)[number];

// ---------- Profesionista ----------

export class GuardarPerfilDto {
  @IsIn(ESPECIALIDADES)
  especialidad: Especialidad;

  /** Número de cédula profesional o de certificación. @example 12345678 */
  @Transform(recortar) @IsString() @Length(5, 40, { message: 'Escribe el número de tu cédula o certificación.' })
  cedula: string;

  /** Presentación que verán los usuarios. @example Nutrióloga con enfoque en hábitos sostenibles. */
  @Transform(recortar) @IsString() @MaxLength(600)
  descripcion: string;
}

export class SubirDocumentoDto {
  @IsIn(TIPOS_DOCUMENTO)
  tipo: TipoDocumento;
}

export class AjustarPlanDto {
  /** Meta diaria en kilocalorías. Nunca puede quedar por debajo del mínimo seguro del usuario. @example 1700 */
  @IsInt({ message: 'Escribe un número entero de kilocalorías.' }) @Min(800) @Max(6000)
  meta: number;
}

export class RecomendarDto {
  @IsIn(TEMAS)
  tema: Tema;

  /** @example Cambia el refresco de la comida por agua natural o mineral con limón. */
  @Transform(recortar) @IsString() @Length(10, 2000, { message: 'Escribe una recomendación de al menos 10 caracteres.' })
  texto: string;
}

export class MensajeDto {
  /** @example ¿Cómo te fue esta semana con las colaciones? */
  @Transform(recortar) @IsString() @Length(1, 2000)
  texto: string;
}

// ---------- Usuario ----------

export class PermisosDto {
  /** Peso, IMC y meta de calorías. */
  @IsOptional() @IsBoolean()
  mediciones?: boolean;

  /** Registro de comidas. */
  @IsOptional() @IsBoolean()
  comidas?: boolean;

  /** Rutina y sesiones completadas. */
  @IsOptional() @IsBoolean()
  rutinas?: boolean;

  /** Fotos de progreso. */
  @IsOptional() @IsBoolean()
  fotos?: boolean;
}

export class ElegirProfesionistaDto {
  @IsUUID()
  profesionistaId: string;

  /** Qué datos le compartes. Lo que no marques queda sin compartir. */
  @IsOptional() @ValidateNested() @Type(() => PermisosDto)
  permisos?: PermisosDto;
}

// ---------- Administración ----------

export class RevisarSolicitudDto {
  @IsIn(['aprobado', 'rechazado'])
  estado: 'aprobado' | 'rechazado';

  /** Obligatorio al rechazar: el profesionista lo ve para corregir. @example La cédula no coincide con el nombre de la cuenta. */
  @ValidateIf((o: RevisarSolicitudDto) => o.estado === 'rechazado' || o.motivo !== undefined)
  @Transform(recortar) @IsString() @Length(5, 300, { message: 'Explica el motivo del rechazo (al menos 5 caracteres).' })
  motivo?: string;
}
