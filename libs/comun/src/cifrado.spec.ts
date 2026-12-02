import { cifrado, cifrar, cifrarBytes, descifrar, descifrarBytes, estaCifrado, olvidarClave } from './cifrado';

const CLAVE = 'a'.repeat(64);

beforeEach(() => {
  process.env.CLAVE_CIFRADO = CLAVE;
  olvidarClave();
});

describe('Cifrado AES-256-GCM', () => {
  it('lo cifrado no contiene el texto original y se recupera igual', () => {
    const c = cifrar('diabetes, 79.6 kg');
    expect(estaCifrado(c)).toBe(true);
    expect(c).not.toContain('diabetes');
    expect(descifrar(c)).toBe('diabetes, 79.6 kg');
  });

  it('el mismo texto da un cifrado distinto cada vez', () => {
    expect(cifrar('82')).not.toBe(cifrar('82'));
  });

  it('conserva acentos, emojis y el texto vacío', () => {
    for (const t of ['', 'Nutrióloga · cédula 12345678', '💪 ánimo']) expect(descifrar(cifrar(t))).toBe(t);
  });

  it('rechaza un valor alterado', () => {
    const c = cifrar('1650');
    const bytes = Buffer.from(c.slice(3), 'base64');
    bytes[bytes.length - 1] ^= 1;
    expect(() => descifrar('c1:' + bytes.toString('base64'))).toThrow();
  });

  it('no se puede leer con otra clave', () => {
    const c = cifrar('embarazo');
    process.env.CLAVE_CIFRADO = 'b'.repeat(64);
    olvidarClave();
    expect(() => descifrar(c)).toThrow();
  });

  it('exige una clave de 32 bytes', () => {
    process.env.CLAVE_CIFRADO = 'corta';
    olvidarClave();
    expect(() => cifrar('x')).toThrow(/CLAVE_CIFRADO/);
  });

  it('acepta la clave en base64', () => {
    process.env.CLAVE_CIFRADO = Buffer.alloc(32, 7).toString('base64');
    olvidarClave();
    expect(descifrar(cifrar('ok'))).toBe('ok');
  });

  it('devuelve tal cual el texto anterior al cifrado', () => {
    expect(descifrar('82.0')).toBe('82.0');
  });

  it('cifra archivos', () => {
    const pdf = Buffer.from('%PDF-1.7 contenido de la cédula');
    const c = cifrarBytes(pdf);
    expect(c.includes(Buffer.from('PDF'))).toBe(false);
    expect(descifrarBytes(c).equals(pdf)).toBe(true);
  });
});

describe('Transformadores de columnas', () => {
  it('números', () => {
    expect(cifrado.numero.from(cifrado.numero.to(79.6))).toBe(79.6);
    expect(cifrado.numero.from('165.0')).toBe(165);
  });

  it('listas y objetos', () => {
    expect(cifrado.json.from(cifrado.json.to(['rodilla', 'diabetes']))).toEqual(['rodilla', 'diabetes']);
    expect(cifrado.json.from('["Tortillas"]')).toEqual(['Tortillas']);
  });

  it('dejan pasar null', () => {
    expect(cifrado.texto.to(null)).toBeNull();
    expect(cifrado.numero.from(null)).toBeNull();
    expect(cifrado.json.to(undefined)).toBeUndefined();
  });
});
