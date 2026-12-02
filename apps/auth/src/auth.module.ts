import { Module } from '@nestjs/common';
import { baseDeDatos, ComunModule } from '@app/comun';
import { AuthController, InternoController, UsuariosController } from './auth.controller';
import { AuthService } from './auth.service';
import { Consentimiento, Token, Usuario } from './auth.entity';

@Module({
  imports: [ComunModule, ...baseDeDatos('auth', [Usuario, Consentimiento, Token])],
  controllers: [AuthController, UsuariosController, InternoController],
  providers: [AuthService],
})
export class AuthModule {}
