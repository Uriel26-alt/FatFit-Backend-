import { Controller, Get, Logger, Module, NotFoundException, Param } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { ApiExcludeController, DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { createProxyMiddleware } from 'http-proxy-middleware';
import type { NextFunction, Request, Response } from 'express';
import { readFileSync } from 'fs';
import { archivosTls, exigirHttps, NOMBRES_SERVICIOS, NombreServicio, opcionesCors, puertoGateway, SERVICIOS, urlServicio } from '@app/comun';

/**
 * API Gateway: única puerta de entrada para el front.
 *   /api/<servicio>/...  → se reenvía al microservicio
 *   /docs                → Swagger con todos los servicios (selector arriba a la derecha)
 * No valida tokens: cada microservicio lo hace con el secreto compartido.
 *
 * Es el único punto expuesto a internet, así que aquí se cifra el tráfico:
 * HTTPS propio (TLS_CERT + TLS_KEY) o detrás de un proxy con EXIGIR_HTTPS=true.
 */
@ApiExcludeController()
@Controller()
class GatewayController {
  @Get()
  inicio() {
    return { nombre: 'FatFit API', docs: '/docs', servicios: NOMBRES_SERVICIOS.map((s) => `/api/${s}`) };
  }

  /** Estado de cada microservicio. */
  @Get('estado')
  async estado() {
    const pares = await Promise.all(
      NOMBRES_SERVICIOS.map(async (s) => {
        try {
          const r = await fetch(`${urlServicio(s)}/estado`, { signal: AbortSignal.timeout(2000) });
          return [s, r.ok ? 'ok' : 'error'] as const;
        } catch {
          return [s, 'caído'] as const;
        }
      }),
    );
    return { gateway: 'ok', ...Object.fromEntries(pares) };
  }

  /** OpenAPI de un servicio, con las rutas apuntando al gateway. */
  @Get('especificaciones/:servicio')
  async especificacion(@Param('servicio') servicio: string) {
    if (!NOMBRES_SERVICIOS.includes(servicio as NombreServicio)) throw new NotFoundException();
    const r = await fetch(`${urlServicio(servicio as NombreServicio)}/docs-json`).catch(() => null);
    if (!r?.ok) throw new NotFoundException(`El servicio ${servicio} no está disponible.`);
    return { ...(await r.json()), servers: [{ url: `/api/${servicio}`, description: 'Gateway' }] };
  }
}

@Module({ imports: [ConfigModule.forRoot({ isGlobal: true })], controllers: [GatewayController] })
class GatewayModule {}

async function bootstrap() {
  const tls = archivosTls();
  // Sin bodyParser: el cuerpo debe llegar intacto al microservicio.
  const app = await NestFactory.create(GatewayModule, {
    bodyParser: false,
    ...(tls ? { httpsOptions: { cert: readFileSync(tls.cert), key: readFileSync(tls.key) } } : {}),
  });
  app.enableCors(opcionesCors());

  // Tokens, contraseñas y datos de salud no deben viajar en claro.
  if (tls || exigirHttps()) {
    app.use((req: Request, res: Response, next: NextFunction) => {
      // Detrás de un proxy, la conexión original viene en x-forwarded-proto.
      const seguro = !!tls || String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https';
      if (seguro) {
        // El navegador y la app recuerdan durante un año que este servidor solo se usa por HTTPS.
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
        return next();
      }
      // Las revisiones de salud de la plataforma llegan por la red interna, sin TLS.
      if (req.path === '/estado') return next();
      if (req.method === 'GET' || req.method === 'HEAD') return res.redirect(308, `https://${req.headers.host}${req.originalUrl}`);
      res.status(403).json({ statusCode: 403, message: 'Esta API solo acepta conexiones HTTPS.' });
    });
  }

  // Las rutas /interno son solo entre microservicios: desde fuera no existen, ni con la clave.
  app.use((req: { path: string }, res: { status: (c: number) => { json: (b: unknown) => void } }, next: () => void) => {
    if (/^\/api\/[^/]+\/interno(\/|$)/i.test(req.path)) res.status(404).json({ statusCode: 404, message: 'Not Found' });
    else next();
  });

  for (const s of NOMBRES_SERVICIOS) {
    app.use(
      `/api/${s}`,
      createProxyMiddleware({
        target: urlServicio(s),
        changeOrigin: true,
        on: {
          error: (_err, _req, res) => {
            if ('writeHead' in res && !res.headersSent) {
              res.writeHead(503, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ statusCode: 503, message: `El servicio de ${s} no está disponible.` }));
            }
          },
        },
      }),
    );
  }

  const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('FatFit API').setVersion('1.0').build());
  SwaggerModule.setup('docs', app, doc, {
    explorer: true,
    customSiteTitle: 'FatFit API',
    swaggerOptions: {
      persistAuthorization: true,
      urls: NOMBRES_SERVICIOS.map((s) => ({ name: SERVICIOS[s].titulo, url: `/especificaciones/${s}` })),
    },
  });

  await app.listen(puertoGateway());
  const log = new Logger('Gateway');
  log.log(`${tls ? 'https' : 'http'}://localhost:${puertoGateway()}/docs`);
  if (tls) log.log('HTTPS directo con el certificado de TLS_CERT.');
  else if (exigirHttps()) log.log('Solo se aceptan conexiones que el proxy recibió por HTTPS.');
  else if (process.env.NODE_ENV === 'production') log.warn('El tráfico NO va cifrado: pon el gateway detrás de HTTPS y define EXIGIR_HTTPS=true (ver README).');
}
bootstrap();
