/** Documentos de verificación: qué archivos se aceptan. Funciones puras (pruebas en documentos.spec.ts). */

export const TAMANO_MAXIMO = 5 * 1024 * 1024;
export const MAXIMO_DOCUMENTOS = 6;

const FIRMAS: { mime: string; bytes: number[] }[] = [
  { mime: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] }, // %PDF-
  { mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { mime: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
];

/**
 * Tipo real del archivo según sus primeros bytes. No se confía en la extensión
 * ni en el tipo que declara el cliente. null = no es un PDF ni una imagen.
 */
export function tipoDeArchivo(contenido: Buffer): string | null {
  const firma = FIRMAS.find((f) => f.bytes.every((b, i) => contenido[i] === b));
  if (firma) return firma.mime;
  // Fotos del celular: WebP (RIFF….WEBP) y HEIC (….ftypheic).
  const marca = contenido.subarray(4, 12).toString('latin1');
  if (contenido.subarray(0, 4).toString('latin1') === 'RIFF' && marca.endsWith('WEBP')) return 'image/webp';
  if (/^ftyp(heic|heix|mif1)/.test(marca)) return 'image/heic';
  return null;
}

/** Nombre seguro para guardar y devolver: sin rutas ni caracteres de control. */
export function nombreSeguro(original: string) {
  // multer entrega el nombre en latin1; los acentos llegan bien al reinterpretarlo como UTF-8.
  const utf8 = Buffer.from(original, 'latin1').toString('utf8');
  const nombre = (utf8.includes('\ufffd') ? original : utf8)
    .split(/[\\/]/)
    .pop()!
    .replace(/[\u0000-\u001f\u007f"]/g, '')
    .trim()
    .slice(-120);
  return nombre || 'documento';
}
