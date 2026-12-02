import { Module } from '@nestjs/common';
import { baseDeDatos, ComunModule } from '@app/comun';
import { AdminController, InternoController, MiProfesionistaController, PerfilController, UsuariosAsignadosController } from './profesionistas.controller';
import { Acceso, Asignacion, Documento, MensajeSeguimiento, PerfilProfesional } from './profesionistas.entity';
import { ProfesionistasService } from './profesionistas.service';
import { SeguimientoService } from './seguimiento.service';

@Module({
  imports: [ComunModule, ...baseDeDatos('profesionistas', [PerfilProfesional, Documento, Asignacion, MensajeSeguimiento, Acceso])],
  controllers: [PerfilController, UsuariosAsignadosController, MiProfesionistaController, AdminController, InternoController],
  providers: [ProfesionistasService, SeguimientoService],
})
export class ProfesionistasModule {}
