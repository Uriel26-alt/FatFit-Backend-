import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import type { ValueTransformer } from 'typeorm';

/**
 * Cifrado de datos sensibles antes de guardarlos (AES-256-GCM).
 *
 * La clave vive en CLAVE_CIFRADO, fuera de la base: quien obtenga una copia de
 * PostgreSQL (respaldo, volcado, acceso directo) no puede leer los datos de salud.
 * Cada valor lleva su propio vector aleatorio y una etiqueta de autenticación,
 * así que también se detecta si alguien lo modificó.
 *
 * Formato guardado:  c1:<base64 de vector(12) + etiqueta(16) + cifrado>
 */
const PREFIJO = 'c1:';
const VECTOR = 12;
const ETIQUETA = 16;

let clave: Buffer | null = null;

/** Lee la clave una sola vez. Acepta 64 caracteres hexadecimales o 32 bytes en base64. */
export function claveDeCifrado(): Buffer {
  if (clave) return clave;
  const v = (process.env.CLAVE_CIFRADO ?? '').trim();
  const b = /^[0-9a-fA-F]{64}$/.test(v) ? Buffer.from(v, 'hex') : Buffer.from(v, 'base64');
  if (b.length !== 32) {
    throw new Error('CLAVE_CIFRADO debe ser una clave de 32 bytes (64 caracteres hexadecimales). Genera una con: openssl rand -hex 32');
  }
  clave = b;
  return b;
}

/** Solo para pruebas: olvida la clave leída. */
export function olvidarClave() {
  clave = null;
}

export function cifrarBytes(datos: Buffer): Buffer {
  const vector = randomBytes(VECTOR);
  const c = createCipheriv('aes-256-gcm', claveDeCifrado(), vector);
  const cifrado = Buffer.concat([c.update(datos), c.final()]);
  return Buffer.concat([vector, c.getAuthTag(), cifrado]);
}

export function descifrarBytes(datos: Buffer): Buffer {
  if (datos.length < VECTOR + ETIQUETA) throw new Error('El dato cifrado está incompleto.');
  const d = createDecipheriv('aes-256-gcm', claveDeCifrado(), datos.subarray(0, VECTOR));
  d.setAuthTag(datos.subarray(VECTOR, VECTOR + ETIQUETA));
  // final() falla si la clave no es la correcta o si el dato fue alterado.
  return Buffer.concat([d.update(datos.subarray(VECTOR + ETIQUETA)), d.final()]);
}

export const estaCifrado = (v: string) => v.startsWith(PREFIJO);

export function cifrar(texto: string): string {
  return PREFIJO + cifrarBytes(Buffer.from(texto, 'utf8')).toString('base64');
}

/**
 * Un valor sin el prefijo es texto que se guardó antes de activar el cifrado
 * (o que viene de las semillas SQL): se devuelve tal cual y cifrarPendientes()
 * lo cifra en el siguiente arranque.
 */
export function descifrar(valor: string): string {
  if (!estaCifrado(valor)) return valor;
  return descifrarBytes(Buffer.from(valor.slice(PREFIJO.length), 'base64')).toString('utf8');
}

const nulo = (v: unknown): v is null | undefined => v === null || v === undefined;

/**
 * Transformadores de TypeORM: la columna es `text` en PostgreSQL y el código
 * sigue trabajando con el tipo original. Una columna cifrada no se puede
 * filtrar, ordenar ni sumar en SQL: eso se hace en el servicio.
 */
export const cifrado = {
  texto: {
    to: (v: unknown) => (nulo(v) ? v : cifrar(String(v))),
    from: (v: unknown) => (nulo(v) ? v : descifrar(String(v))),
  } satisfies ValueTransformer,
  numero: {
    to: (v: unknown) => (nulo(v) ? v : cifrar(String(v))),
    from: (v: unknown) => (nulo(v) ? v : Number(descifrar(String(v)))),
  } satisfies ValueTransformer,
  json: {
    to: (v: unknown) => (nulo(v) ? v : cifrar(JSON.stringify(v))),
    from: (v: unknown) => (nulo(v) ? v : JSON.parse(descifrar(String(v)))),
  } satisfies ValueTransformer,
};
