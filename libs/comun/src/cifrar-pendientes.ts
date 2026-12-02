import { Logger } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { cifrar, claveDeCifrado, estaCifrado } from './cifrado';

export type TablaCifrada = { tabla: string; id: string; columnas: string[] };

/**
 * Cifra los valores que todavía estén en texto plano (datos anteriores al
 * cifrado y cuentas de prueba de db/03_cuentas_prueba.sql). Cada servicio lo
 * ejecuta al arrancar con sus propias tablas; si no hay nada pendiente solo
 * hace una consulta por tabla. También comprueba que la clave exista.
 */
export async function cifrarPendientes(db: DataSource, tablas: TablaCifrada[]) {
  claveDeCifrado();
  let total = 0;
  for (const { tabla, id, columnas } of tablas) {
    const pendiente = columnas.map((c) => `(${c} IS NOT NULL AND ${c} NOT LIKE 'c1:%')`).join(' OR ');
    const filas: Record<string, string | null>[] = await db.query(`SELECT ${id} AS id, ${columnas.join(', ')} FROM ${tabla} WHERE ${pendiente}`);
    for (const fila of filas) {
      const cambios = columnas.filter((c) => fila[c] !== null && !estaCifrado(fila[c]!));
      const valores = cambios.map((c) => cifrar(fila[c]!));
      await db.query(`UPDATE ${tabla} SET ${cambios.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE ${id} = $1`, [fila.id, ...valores]);
    }
    total += filas.length;
  }
  if (total) new Logger('Cifrado').log(`Se cifraron ${total} registros que estaban en texto plano.`);
  return total;
}
