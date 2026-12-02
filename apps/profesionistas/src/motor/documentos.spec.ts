import { nombreSeguro, tipoDeArchivo } from './documentos';

describe('Tipo de archivo por contenido', () => {
  it('reconoce PDF, JPG y PNG', () => {
    expect(tipoDeArchivo(Buffer.from('%PDF-1.7\n...'))).toBe('application/pdf');
    expect(tipoDeArchivo(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe('image/jpeg');
    expect(tipoDeArchivo(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
  });
  it('reconoce las fotos del celular (WebP y HEIC)', () => {
    expect(tipoDeArchivo(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]))).toBe('image/webp');
    expect(tipoDeArchivo(Buffer.concat([Buffer.alloc(4), Buffer.from('ftypheic'), Buffer.alloc(8)]))).toBe('image/heic');
  });
  it('rechaza lo demás aunque se llame .pdf', () => {
    expect(tipoDeArchivo(Buffer.from('<html><script>alert(1)</script>'))).toBeNull();
    expect(tipoDeArchivo(Buffer.from('MZ\u0090'))).toBeNull();
    expect(tipoDeArchivo(Buffer.alloc(0))).toBeNull();
  });
});

describe('Nombre del archivo', () => {
  it('quita rutas y caracteres de control', () => {
    expect(nombreSeguro('../../etc/passwd')).toBe('passwd');
    expect(nombreSeguro('C:\\Users\\ana\\cedula.pdf')).toBe('cedula.pdf');
    expect(nombreSeguro('ced"ula\n.pdf')).toBe('cedula.pdf');
  });
  it('recupera los acentos que multer entrega en latin1', () => {
    expect(nombreSeguro(Buffer.from('cédula.pdf', 'utf8').toString('latin1'))).toBe('cédula.pdf');
  });
  it('nunca queda vacío', () => {
    expect(nombreSeguro('')).toBe('documento');
  });
});
