import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiExcludeController, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { isUUID } from 'class-validator';
import type { Response } from 'express';
import { Interno, Roles, UsuarioActual } from '@app/comun';
import type { UsuarioToken } from '@app/comun';
import { TAMANO_MAXIMO } from './motor/documentos';
import { AjustarPlanDto, ElegirProfesionistaDto, GuardarPerfilDto, MensajeDto, PermisosDto, RecomendarDto, RevisarSolicitudDto, SubirDocumentoDto } from './profesionistas.dto';
import { ESTADOS, TIPOS_DOCUMENTO } from './profesionistas.entity';
import type { EstadoVerificacion } from './profesionistas.entity';
import { ProfesionistasService } from './profesionistas.service';
import type { Archivo } from './profesionistas.service';
import { SeguimientoService } from './seguimiento.service';

@ApiTags('Mi perfil profesional')
@Roles('profesionista')
@Controller('yo')
export class PerfilController {
  constructor(private readonly svc: ProfesionistasService) {}

  @Get()
  @ApiOperation({ summary: 'Mi perfil profesional, su estado de verificación y mis documentos' })
  perfil(@UsuarioActual() u: UsuarioToken) {
    return this.svc.perfil(u.id);
  }

  @Put()
  @ApiOperation({
    summary: 'Guardar especialidad, cédula y presentación',
    description: 'La solicitud queda `pendiente` hasta que un administrador la revise. Corregir un rechazo, o cambiar la cédula o la especialidad ya aprobadas, la manda de nuevo a revisión.',
  })
  guardar(@UsuarioActual() u: UsuarioToken, @Body() dto: GuardarPerfilDto) {
    return this.svc.guardar(u.id, dto);
  }

  @Post('documentos')
  // El tope del servicio (5 MB) da el mensaje en español; este solo evita cargas enormes en memoria.
  @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: TAMANO_MAXIMO * 2, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['tipo', 'archivo'],
      properties: { tipo: { type: 'string', enum: TIPOS_DOCUMENTO }, archivo: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({ summary: 'Subir mi cédula o certificación', description: 'PDF o imagen de hasta 5 MB. Se revisa el contenido real del archivo y se guarda cifrado.' })
  subir(@UsuarioActual() u: UsuarioToken, @Body() dto: SubirDocumentoDto, @UploadedFile() archivo?: Archivo) {
    return this.svc.subirDocumento(u.id, dto.tipo, archivo);
  }

  @Delete('documentos/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Borrar un documento (solo mientras no esté aprobado mi perfil)' })
  async borrar(@UsuarioActual() u: UsuarioToken, @Param('id', ParseUUIDPipe) id: string) {
    await this.svc.borrarDocumento(u.id, id);
  }
}

@ApiTags('Mis usuarios')
@Roles('profesionista')
@Controller('usuarios')
export class UsuariosAsignadosController {
  constructor(private readonly svc: SeguimientoService) {}

  @Get()
  @ApiOperation({ summary: 'Usuarios asignados con el resumen de su avance', description: 'Lista vacía mientras mi perfil no esté verificado. Cada fila solo usa los datos que ese usuario autorizó.' })
  listar(@UsuarioActual() u: UsuarioToken) {
    return this.svc.listar(u.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Historial autorizado de un usuario', description: 'Solo incluye lo que el usuario compartió. La consulta queda en la bitácora de accesos.' })
  detalle(@UsuarioActual() u: UsuarioToken, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.detalle(u.id, id);
  }

  @Patch(':id/plan')
  @ApiOperation({ summary: 'Ajustar la meta diaria de calorías', description: 'Sustituye a la meta calculada. Se rechaza si queda por debajo del mínimo seguro del usuario.' })
  ajustarMeta(@UsuarioActual() u: UsuarioToken, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AjustarPlanDto) {
    return this.svc.ajustarMeta(u.id, id, dto.meta);
  }

  @Post(':id/recomendaciones')
  @ApiOperation({ summary: 'Publicar una recomendación firmada', description: 'Lleva mi nombre, especialidad y cédula. Tiene prioridad sobre las automáticas y las de Fati.' })
  recomendar(@UsuarioActual() u: UsuarioToken, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RecomendarDto) {
    return this.svc.recomendar(u, id, dto);
  }

  @Get(':id/mensajes')
  @ApiOperation({ summary: 'Conversación con un usuario (marca sus mensajes como leídos)' })
  mensajes(@UsuarioActual() u: UsuarioToken, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.mensajesCon(u.id, id);
  }

  @Post(':id/mensajes')
  @ApiOperation({ summary: 'Enviar un mensaje a un usuario' })
  enviar(@UsuarioActual() u: UsuarioToken, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MensajeDto) {
    return this.svc.enviarA(u.id, id, dto.texto);
  }
}

@ApiTags('Mi profesionista (usuario del plan Pro)')
@Roles('usuario')
@Controller()
export class MiProfesionistaController {
  constructor(private readonly svc: SeguimientoService) {}

  @Get('disponibles')
  @ApiOperation({ summary: 'Profesionistas verificados que puedo elegir' })
  disponibles() {
    return this.svc.disponibles();
  }

  @Get('mi-profesionista')
  @ApiOperation({ summary: 'Mi profesionista y lo que le comparto', description: '`profesionista` es null si todavía no elijo a nadie.' })
  mio(@UsuarioActual() u: UsuarioToken) {
    return this.svc.miProfesionista(u.id);
  }

  @Post('mi-profesionista')
  @HttpCode(200)
  @ApiOperation({ summary: 'Elegir o cambiar de profesionista', description: 'Requiere un plan que incluya seguimiento profesional (Pro). Lo que no se marque en `permisos` no se comparte.' })
  elegir(@UsuarioActual() u: UsuarioToken, @Body() dto: ElegirProfesionistaDto) {
    return this.svc.elegir(u.id, dto);
  }

  @Patch('mi-profesionista/permisos')
  @ApiOperation({ summary: 'Cambiar qué datos comparto', description: 'El cambio aplica de inmediato: lo que se retire deja de enviarse al profesionista.' })
  permisos(@UsuarioActual() u: UsuarioToken, @Body() dto: PermisosDto) {
    return this.svc.cambiarPermisos(u.id, dto);
  }

  @Delete('mi-profesionista')
  @HttpCode(204)
  @ApiOperation({ summary: 'Terminar el seguimiento', description: 'El profesionista deja de ver mis datos y mi meta vuelve a calcularse sola.' })
  async terminar(@UsuarioActual() u: UsuarioToken) {
    await this.svc.terminar(u.id);
  }

  @Get('mi-profesionista/mensajes')
  @ApiOperation({ summary: 'Mi conversación con mi profesionista (marca sus mensajes como leídos)' })
  mensajes(@UsuarioActual() u: UsuarioToken) {
    return this.svc.misMensajes(u.id);
  }

  @Post('mi-profesionista/mensajes')
  @ApiOperation({ summary: 'Escribirle a mi profesionista' })
  enviar(@UsuarioActual() u: UsuarioToken, @Body() dto: MensajeDto) {
    return this.svc.escribirAMiProfesionista(u.id, dto.texto);
  }

  @Get('mi-profesionista/accesos')
  @ApiOperation({ summary: 'Quién consultó o modificó mis datos y cuándo' })
  accesos(@UsuarioActual() u: UsuarioToken) {
    return this.svc.misAccesos(u.id);
  }
}

@ApiTags('Administración')
@Controller()
export class AdminController {
  constructor(
    private readonly svc: ProfesionistasService,
    private readonly seguimiento: SeguimientoService,
  ) {}

  @Roles('admin')
  @Get('solicitudes')
  @ApiQuery({ name: 'estado', required: false, enum: ESTADOS })
  @ApiOperation({ summary: 'Solicitudes de verificación con sus documentos (solo admin)' })
  solicitudes(@Query('estado') estado?: string) {
    return this.svc.solicitudes(ESTADOS.includes(estado as EstadoVerificacion) ? (estado as EstadoVerificacion) : undefined);
  }

  @Roles('admin')
  @Patch('solicitudes/:usuarioId')
  @ApiOperation({ summary: 'Aprobar o rechazar a un profesionista (solo admin)', description: 'Rechazar exige un motivo. Solo los aprobados aparecen como verificados y pueden recibir usuarios.' })
  revisar(@UsuarioActual() u: UsuarioToken, @Param('usuarioId', ParseUUIDPipe) usuarioId: string, @Body() dto: RevisarSolicitudDto) {
    return this.svc.revisar(u.id, usuarioId, dto);
  }

  @Roles('admin', 'profesionista')
  @Get('documentos/:id')
  @ApiOperation({ summary: 'Descargar un documento de verificación', description: 'El administrador puede abrir cualquiera; el profesionista, solo los suyos.' })
  async documento(@UsuarioActual() u: UsuarioToken, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const d = await this.svc.descargar(u, id);
    res.set({
      'Content-Type': d.tipoMime,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(d.nombreArchivo)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(d.contenido);
  }

  @Roles('admin')
  @Get('accesos')
  @ApiQuery({ name: 'usuarioId', required: false })
  @ApiQuery({ name: 'profesionistaId', required: false })
  @ApiOperation({ summary: 'Bitácora de accesos de profesionistas a datos de usuarios (solo admin)', description: 'Registra quién, a quién, qué hizo y cuándo; no contiene datos de salud.' })
  accesos(@Query('usuarioId') usuarioId?: string, @Query('profesionistaId') profesionistaId?: string) {
    return this.seguimiento.bitacora({ usuarioId: isUUID(usuarioId) ? usuarioId : undefined, profesionistaId: isUUID(profesionistaId) ? profesionistaId : undefined });
  }
}

/** Solo entre microservicios (cabecera x-clave-interna). */
@ApiExcludeController()
@Interno()
@Controller('interno')
export class InternoController {
  constructor(private readonly svc: ProfesionistasService) {}

  @Delete('usuarios/:id')
  @HttpCode(204)
  async borrar(@Param('id', ParseUUIDPipe) id: string) {
    await this.svc.borrarTodo(id);
  }
}
