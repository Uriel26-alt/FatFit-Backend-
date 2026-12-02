# FatFit — Backend

Microservicios de FatFit con **NestJS 12 (TypeScript)** y **PostgreSQL 16**. Cada servicio publica su documentación con **Swagger**, así que todo se prueba desde el navegador, sin Postman.

Cubre las fases 1 a 3 del proyecto (registro y roles, perfil, cálculo base y rutinas; alimentos, análisis y seguimiento; Fati con cuotas y planes) y el seguimiento profesional de la fase 4: verificación de profesionistas, usuarios asignados con permisos, recomendaciones firmadas, mensajes y bitácora de accesos. Los datos de salud se guardan **cifrados**.

## Arquitectura

```mermaid
flowchart LR
  App["App FatFit<br/>(Expo: iOS, Android, web)"] -->|HTTP + JWT| GW["API Gateway :3000<br/>/api/&lt;servicio&gt; · /docs"]
  GW --> AUTH["auth :3001"]
  GW --> SALUD["salud :3002"]
  GW --> ENT["entrenamiento :3003"]
  GW --> NUT["nutricion :3004"]
  GW --> FATI["fati :3005"]
  GW --> PRO["profesionistas :3006"]
  ENT -. perfil y cálculo .-> SALUD
  NUT -. meta diaria .-> SALUD
  FATI -. resultados ya calculados .-> SALUD & ENT & NUT
  AUTH -. borrado total .-> SALUD & ENT & NUT & FATI & PRO
  PRO -. solo lo que el usuario autorizó .-> SALUD & ENT & NUT
  PRO -. nombres y plan .-> AUTH & FATI
  NUT -. código de barras .-> OFF[("Open Food Facts")]
  FATI -. solo si hay cuota .-> LLM[("LLM · Claude")]
  AUTH & SALUD & ENT & NUT & FATI & PRO --> DB[("PostgreSQL · base fatfit<br/>un esquema por servicio")]
```

| Servicio | Puerto | Esquema | Qué hace |
|---|---|---|---|
| gateway | 3000 | — | Única entrada para el front. Reenvía `/api/<servicio>/…` y junta todos los Swagger en `/docs`. |
| auth | 3001 | `auth` | Registro con consentimiento explícito, login, JWT, roles, recuperación de contraseña, borrado total de la cuenta. |
| salud | 3002 | `salud` | Perfil inicial, historial de peso y **motor de reglas**: IMC, Mifflin-St Jeor, gasto diario, meta con mínimo seguro, macros. |
| entrenamiento | 3003 | `entrenamiento` | Catálogo de ejercicios, **motor de rutinas** (filtra por tiempo, equipo, nivel y contraindicaciones), sesiones y racha. |
| nutricion | 3004 | `nutricion` | Catálogo de alimentos (propio + Open Food Facts por código de barras), registro de comidas y **análisis** con sustitutos. |
| fati | 3005 | `fati` | Planes, suscripción, **cuota de IA validada en el servidor**, chat con Fati y validación de la respuesta del modelo. |
| profesionistas | 3006 | `profesionistas` | Perfil profesional y documentos, **verificación por el administrador**, usuarios asignados, permisos de lo que comparte cada usuario, mensajes y bitácora de accesos. |

**Cómo se reparte la responsabilidad**

- Cada servicio es dueño de su esquema; no hay llaves foráneas entre esquemas. Lo que los une es el `usuario_id` que viaja en el JWT.
- Todos validan el JWT por su cuenta con el secreto compartido, así que funcionan igual detrás del gateway o directo en su puerto.
- Cuando un servicio necesita datos de otro, lo llama por HTTP reenviando el token del usuario, y el otro aplica sus mismas reglas de acceso.
- El servicio de profesionistas no guarda datos de salud: los pide a salud, nutrición y entrenamiento por rutas `/interno` (cabecera `x-clave-interna`), y solo lo que el usuario autorizó. El gateway no publica esas rutas.
- Los cálculos viven en funciones puras con pruebas unitarias (`apps/*/src/motor/`). Fati no calcula: recibe los resultados y solo redacta.

### Flujo de una pregunta a Fati

```mermaid
sequenceDiagram
  participant App
  participant Fati as fati
  participant Otros as salud · entrenamiento · nutricion
  participant LLM
  App->>Fati: POST /mensajes
  Fati->>Fati: aparta 1 petición de la cuota (una sola sentencia SQL)
  alt cuota agotada
    Fati-->>App: cuotaAgotada, fecha de renovación, subir de plan
  else hay cuota
    Fati->>Otros: cálculo, rutina, comidas, análisis
    Fati->>LLM: instrucciones + DATOS ya calculados
    LLM-->>Fati: texto
    Fati->>Fati: valida cifras, ejercicios permitidos y tono
    Note over Fati: si no hay modelo, falla o no pasa la validación → plantilla de reglas
    Fati-->>App: respuesta + cuota restante + aviso médico
  end
```

## Puesta en marcha

Requisitos: Node 20.19 o superior y Docker.

```bash
npm install
cp .env.example .env        # cambia JWT_SECRETO y CLAVE_INTERNA, y pon CLAVE_CIFRADO (openssl rand -hex 32)
npm run db:levantar         # PostgreSQL en Docker (puerto 5433) con esquema y semillas
npm run dev                 # los 7 servicios en modo desarrollo
```

Si tu base ya tenía datos del esquema anterior, actualízala **sin borrarlos** con `npm run db:migrar` (ver [Datos cifrados](#datos-cifrados)).

Abre **http://localhost:3000/docs** y elige el servicio en el selector de arriba a la derecha. Cada servicio también tiene su Swagger propio en `http://localhost:<puerto>/docs`.

Para probar con sesión: ejecuta `POST /login` en **Auth**, copia `tokenAcceso`, pulsa **Authorize** y pégalo. El gateway recuerda el token al cambiar de servicio.

| Cuenta de prueba | Contraseña | Rol |
|---|---|---|
| `ana@fatfit.mx` | `Ana12345` | usuario (la usuaria de ejemplo del front, con perfil y pesos; plan Básico) |
| `admin@fatfit.mx` | `Admin1234` | admin |
| `laura@fatfit.mx` | `Laura1234` | profesionista ya verificada (nutrióloga) |
| `carlos@fatfit.mx` | `Carlos1234` | usuario del plan Pro asignado a Laura, con una recomendación y un mensaje |
| `pedro@fatfit.mx` | `Pedro1234` | profesionista con la verificación pendiente |

Otros comandos:

| Comando | Para qué |
|---|---|
| `npm test` | Pruebas unitarias de los motores de reglas |
| `npm run typecheck` | Revisión de tipos de todo el repositorio |
| `npm run build` y `npm start` | Compilar y ejecutar sin modo desarrollo |
| `npm run dev:salud` (o `dev:auth`, …) | Un solo servicio |
| `npm run db:aplicar` | **Borra todos los datos** y vuelve a aplicar esquema y semillas |
| `npm run db:migrar` | Actualiza una base con datos al esquema nuevo **sin borrar nada** |
| `npm run db:psql` | Consola SQL |

Sin Docker: crea una base en tu PostgreSQL, ejecuta `db/01_esquema.sql` y `db/02_semillas.sql` con `psql`, y pon su URL en `DATABASE_URL`. Con Docker Compose también sirve `docker compose up -d`.

### Fati con o sin modelo

Sin `ANTHROPIC_API_KEY` en `.env`, Fati contesta con plantillas armadas con los cálculos; todo lo demás (cuotas, historial, validación) funciona igual. Con la llave, redacta el modelo indicado en `FATI_MODELO` y cada pregunta tiene costo en la cuenta de Anthropic.

## Seguimiento profesional

Todo está en `/api/profesionistas` (Swagger: servicio **Profesionistas**). El front lo consume desde `src/api/profesionista.ts`.

| Quién | Rutas | Qué hace |
|---|---|---|
| Profesionista | `GET` `PUT /yo` · `POST /yo/documentos` | Perfil profesional y cédula o certificación (PDF o imagen, 5 MB). Queda `pendiente` hasta que un administrador lo revise. |
| Profesionista | `GET /usuarios` · `GET /usuarios/{id}` | Usuarios asignados con su avance, y el historial que cada uno autorizó. Cada consulta queda en la bitácora. |
| Profesionista | `PATCH /usuarios/{id}/plan` · `POST /usuarios/{id}/recomendaciones` · `GET` `POST /usuarios/{id}/mensajes` | Ajustar la meta diaria (nunca bajo el mínimo seguro), recomendaciones firmadas y mensajes. |
| Usuario (plan Pro) | `GET /disponibles` · `GET` `POST` `DELETE /mi-profesionista` · `PATCH /mi-profesionista/permisos` · `GET` `POST /mi-profesionista/mensajes` · `GET /mi-profesionista/accesos` | Elegir profesionista, decidir qué compartir (mediciones, comidas, rutinas, fotos), escribirle y ver quién consultó sus datos. |
| Admin | `GET /solicitudes` · `PATCH /solicitudes/{usuarioId}` · `GET /documentos/{id}` · `GET /accesos` | Revisar documentos, aprobar o rechazar con motivo y consultar la bitácora. |

Reglas:

- Un profesionista solo ve a un usuario si está **verificado**, la asignación está **activa** y el usuario sigue en un plan que incluye profesionista. Si falta cualquiera de las tres, pierde el acceso en ese momento.
- Lo que el usuario no autorizó no se pide a los otros servicios ni viaja en la respuesta. Por omisión no se comparte nada.
- La meta que fija el profesionista sustituye a la calculada (`metaDeProfesionista: true` en `/salud/calculo`) y vuelve al motor de reglas cuando termina el seguimiento.
- Las recomendaciones del profesionista se guardan en salud con su firma (nombre, especialidad y cédula): el usuario las ve primero y Fati las respeta.
- Cambiar la cédula o la especialidad ya aprobadas manda el perfil otra vez a revisión.

## Datos cifrados

Los datos de salud se cifran en el servicio antes de llegar a PostgreSQL, con **AES-256-GCM** y la clave de `CLAVE_CIFRADO` (`libs/comun/src/cifrado.ts`). Quien obtenga una copia de la base, un respaldo o acceso directo a las tablas solo ve valores como `c1:NpbwtXQp2hX…`.

| Esquema | Qué va cifrado |
|---|---|
| `salud` | Edad, sexo, altura, peso inicial, nivel de actividad, objetivo, condiciones, alimentos, meta del profesionista, cada medición de peso y el texto y la firma de las recomendaciones |
| `nutricion` | Cada registro de comida: alimento, porción, cantidad, calorías y macronutrientes |
| `entrenamiento` | Nombre, nota y parámetros de la rutina (delatan condiciones de salud) |
| `fati` | El texto de la conversación |
| `profesionistas` | Cédula, mensajes con el usuario y los archivos de los documentos |

Lo que conviene saber:

- **Respalda `CLAVE_CIFRADO` fuera del servidor de base de datos.** Sin ella los datos no se pueden recuperar, y no se debe cambiar mientras haya datos guardados con la anterior.
- Una columna cifrada no se puede filtrar ni sumar en SQL: esos cálculos se hacen en el servicio después de descifrar.
- Cada valor lleva su propio vector aleatorio y una etiqueta de autenticación: el mismo dato nunca se ve igual dos veces y un valor alterado se rechaza al leerlo.
- Las cuentas de prueba y los datos anteriores al cifrado están en texto plano en la base; cada servicio los cifra al arrancar (`cifrarPendientes`).
- Siguen en claro, porque se buscan o se ordenan en SQL: nombre y correo de la cuenta, fechas, plan, catálogos y los permisos. Las contraseñas ya iban con bcrypt.
- Esto protege los datos **guardados**. Para el tráfico entre la app y el servidor, ver [Tráfico cifrado](#tráfico-cifrado-https).

## Tráfico cifrado (HTTPS)

El gateway es lo único expuesto a internet; por ahí pasan contraseñas, tokens y datos de salud, así que fuera de tu máquina debe ir siempre por HTTPS. Hay tres formas, según dónde lo despliegues:

| Dónde | Qué hacer |
|---|---|
| Servidor propio con Docker | En `.env`: `DOMINIO=api.tudominio.com`, `EXIGIR_HTTPS=true`, `ENLACE_GATEWAY=127.0.0.1` y `URL_PUBLICA=https://api.tudominio.com`. Luego `docker compose --profile https up -d --build`. Caddy obtiene y renueva solo el certificado de Let's Encrypt (el dominio debe apuntar al servidor, con los puertos 80 y 443 abiertos). |
| Plataforma que ya da HTTPS (Render, Railway, Fly…) | Solo `EXIGIR_HTTPS=true` y `URL_PUBLICA=https://…`. |
| Sin proxy | `TLS_CERT` y `TLS_KEY` con las rutas del certificado y su llave: el gateway atiende HTTPS directamente. |

Con cualquiera de las tres, el gateway:

- redirige a HTTPS las peticiones `GET` que lleguen en claro y **rechaza** las demás (403) para que un token o una contraseña no se envíen dos veces sin cifrar;
- responde con `Strict-Transport-Security`, así el navegador y la app no vuelven a intentar HTTP;
- avisa en el arranque si está en producción sin HTTPS.

En el front, la app de producción debe apuntar al dominio seguro: `EXPO_PUBLIC_API_URL=https://api.tudominio.com/api`. Define también `ORIGENES_CORS` con el dominio de la web.

En desarrollo (`npm run dev`, Expo Go en la misma red wifi) se sigue usando `http://…:3000`: un certificado hecho en casa no lo acepta el celular. Los microservicios y PostgreSQL se hablan por la red interna de Docker, que no sale a internet.

## Estructura

```
db/                     01_esquema.sql · 02_semillas.sql · 03_cuentas_prueba.sql · migraciones/ · db.sh
libs/comun/src/         JWT y roles, Swagger, conexión, cifrado, llamadas entre servicios, fechas
apps/gateway/src/       proxy y Swagger unificado
apps/<servicio>/src/
  main.ts               arranque
  *.module.ts           módulo
  *.controller.ts       rutas (lo que se ve en Swagger)
  *.service.ts          lógica y acceso a datos
  *.entity.ts           tablas
  *.dto.ts              validación de entradas
  motor/                reglas puras + pruebas (*.spec.ts)
```

Las tablas se crean con los scripts de `db/`, no desde el código (`synchronize` está apagado): si cambias una tabla, cambia el SQL y la entidad, y agrega una migración en `db/migraciones/` para las bases que ya tienen datos.

## Reglas de seguridad ya aplicadas

- Contraseñas con bcrypt; tokens de refresco y recuperación de un solo uso, guardados como hash.
- Cada consulta filtra por el usuario del token: nadie lee datos de otra persona. El rol `admin` administra cuentas, planes y catálogos y solo ve métricas agregadas.
- Los datos de salud se guardan cifrados (AES-256-GCM); ver [Datos cifrados](#datos-cifrados).
- Un profesionista solo ve lo que el usuario le autorizó, y cada consulta queda en una bitácora que el propio usuario puede revisar.
- Los documentos de verificación se validan por su contenido real (no por la extensión), se guardan cifrados y solo los descarga su dueño o un administrador.
- Las rutas entre microservicios (`/interno`) no se publican en el gateway.
- La meta nunca baja del mínimo calórico seguro; embarazo, cardiopatía, diabetes o IMC extremo generan la recomendación de consulta médica desde el primer día.
- La cuota de Fati se valida y descuenta en el servidor, con una sentencia atómica.
- La respuesta del modelo se descarta si cita calorías que el servidor no calculó, ejercicios fuera de la rutina filtrada o lenguaje de culpa.
- Eliminar la cuenta borra los datos en todos los servicios antes de borrar el usuario.

## Pendiente (fases 4 y 5 y decisiones abiertas)

- En el front: las pantallas del usuario para elegir profesionista, sus permisos y mensajes, y la de verificación del administrador. Las rutas ya existen.
- Alerta del primer mes y notificaciones push (el umbral ya está en `fati.configuracion`).
- Fotos de progreso (el permiso `fotos` ya se guarda, las fotos todavía no).
- Pagos reales: el cambio de plan es inmediato y está simulado; falta Stripe / RevenueCat. Los precios de las semillas son provisionales.
- Envío de correos: la recuperación de contraseña devuelve el token en la respuesta mientras no sea producción.
- Seguridad a nivel de fila en PostgreSQL: hoy el aislamiento lo aplica cada servicio en sus consultas.
- Rotación de `CLAVE_CIFRADO` (el prefijo `c1:` de cada valor deja lugar para una segunda clave) y cifrado del nombre y el correo de las cuentas.
