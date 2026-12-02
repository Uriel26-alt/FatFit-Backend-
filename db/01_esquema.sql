-- =====================================================================
-- FatFit · Esquema de base de datos (PostgreSQL 16)
-- Una sola base con un esquema por microservicio. Cada servicio es dueño
-- de sus tablas: no hay llaves foráneas entre esquemas; el vínculo entre
-- servicios es usuario_id (el id de auth.usuarios que viaja en el JWT).
--
-- Datos cifrados: las columnas marcadas «cifrado» son `text` y guardan el
-- valor ya cifrado por el servicio (AES-256-GCM, clave en CLAVE_CIFRADO).
-- PostgreSQL nunca ve el dato original, así que esas columnas no se pueden
-- filtrar ni sumar en SQL y sus rangos válidos los revisa el servicio.
--
-- ATENCIÓN: este script BORRA y vuelve a crear todos los esquemas.
-- Para actualizar una base que ya tiene datos usa db/migraciones/.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DROP SCHEMA IF EXISTS auth, salud, entrenamiento, nutricion, fati, profesionistas CASCADE;
CREATE SCHEMA auth;
CREATE SCHEMA salud;
CREATE SCHEMA entrenamiento;
CREATE SCHEMA nutricion;
CREATE SCHEMA fati;
CREATE SCHEMA profesionistas;

-- =====================================================================
-- auth · cuentas, roles, consentimientos y tokens
-- =====================================================================

CREATE TABLE auth.usuarios (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre          text NOT NULL CHECK (length(trim(nombre)) >= 2),
  correo          text NOT NULL UNIQUE CHECK (correo = lower(correo)),
  contrasena_hash text NOT NULL,
  rol             text NOT NULL DEFAULT 'usuario' CHECK (rol IN ('usuario', 'profesionista', 'admin')),
  activo          boolean NOT NULL DEFAULT true,
  creado_en       timestamptz NOT NULL DEFAULT now(),
  actualizado_en  timestamptz NOT NULL DEFAULT now()
);

-- Consentimiento explícito: términos y tratamiento de datos de salud, con la versión del aviso.
CREATE TABLE auth.consentimientos (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id  uuid NOT NULL REFERENCES auth.usuarios (id) ON DELETE CASCADE,
  tipo        text NOT NULL CHECK (tipo IN ('terminos', 'datos_salud')),
  version     text NOT NULL,
  aceptado_en timestamptz NOT NULL DEFAULT now(),
  UNIQUE (usuario_id, tipo, version)
);

-- Tokens de refresco y de recuperación de contraseña. Solo se guarda el hash.
CREATE TABLE auth.tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id  uuid NOT NULL REFERENCES auth.usuarios (id) ON DELETE CASCADE,
  tipo        text NOT NULL CHECK (tipo IN ('refresco', 'recuperacion')),
  token_hash  text NOT NULL UNIQUE,
  expira_en   timestamptz NOT NULL,
  usado_en    timestamptz,
  creado_en   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tokens_usuario_idx ON auth.tokens (usuario_id, tipo);

-- =====================================================================
-- salud · perfil inicial, condiciones, mediciones y recomendaciones
-- =====================================================================

CREATE TABLE salud.perfiles_salud (
  usuario_id           uuid PRIMARY KEY,
  edad                 text,                          -- cifrado · 14 a 100
  sexo                 text,                          -- cifrado · mujer | hombre
  altura_cm            text,                          -- cifrado · 100 a 250
  peso_inicial_kg      text,                          -- cifrado · 30 a 300
  nivel_actividad      text,                          -- cifrado · sedentario | ligero | moderado | activo | muyActivo
  objetivo             text,                          -- cifrado · bajar | mantener | ganar
  lugar                text NOT NULL DEFAULT 'casa' CHECK (lugar IN ('casa', 'casaEquipo', 'gimnasio', 'parque')),
  minutos              smallint NOT NULL DEFAULT 30 CHECK (minutos BETWEEN 10 AND 120),
  condiciones          text NOT NULL DEFAULT '[]',    -- cifrado · lista JSON: rodilla, lumbar, hipertension, diabetes, cardiopatia, embarazo
  condicion_otra       text NOT NULL DEFAULT '',      -- cifrado
  alimentos            text NOT NULL DEFAULT '[]',    -- cifrado · lista JSON
  alimento_otro        text NOT NULL DEFAULT '',      -- cifrado
  meta_profesional     text,                          -- cifrado · kcal que fijó el profesionista; NULL = la calcula el motor
  meta_profesional_por uuid,
  creado_en            timestamptz NOT NULL DEFAULT now(),
  actualizado_en       timestamptz NOT NULL DEFAULT now()
);

-- Un registro de peso por día.
CREATE TABLE salud.mediciones (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id uuid NOT NULL REFERENCES salud.perfiles_salud (usuario_id) ON DELETE CASCADE,
  fecha      date NOT NULL,
  peso_kg    text NOT NULL,                           -- cifrado · 30 a 300
  creado_en  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (usuario_id, fecha)
);

-- Recomendaciones con su origen. Las de profesionista van firmadas y tienen prioridad.
CREATE TABLE salud.recomendaciones (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id uuid NOT NULL REFERENCES salud.perfiles_salud (usuario_id) ON DELETE CASCADE,
  origen     text NOT NULL CHECK (origen IN ('reglas', 'fati', 'profesionista')),
  tipo       text NOT NULL,                           -- reglas: consulta_medica · profesionista: alimentacion | ejercicio | habitos
  texto      text NOT NULL,                           -- cifrado
  vigente    boolean NOT NULL DEFAULT true,
  autor_id   uuid,                                    -- profesionista que la escribió
  firma      text,                                    -- cifrado · JSON {nombre, especialidad, cedula} al momento de firmar
  creado_en  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX recomendaciones_reglas_idx ON salud.recomendaciones (usuario_id, tipo) WHERE origen = 'reglas';
CREATE INDEX recomendaciones_autor_idx ON salud.recomendaciones (usuario_id, autor_id) WHERE origen = 'profesionista';

-- =====================================================================
-- entrenamiento · catálogo de ejercicios, rutinas y sesiones
-- =====================================================================

CREATE TABLE entrenamiento.ejercicios (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre            text NOT NULL UNIQUE,
  tipo              text NOT NULL CHECK (tipo IN ('calentamiento', 'fuerza', 'cardio', 'estiramiento')),
  grupo_muscular    text NOT NULL CHECK (grupo_muscular IN ('piernas', 'gluteos', 'pecho', 'espalda', 'hombros', 'core', 'cuerpo_completo')),
  nivel             smallint NOT NULL CHECK (nivel BETWEEN 1 AND 3),          -- 1 principiante · 2 intermedio · 3 avanzado
  equipo            text NOT NULL CHECK (equipo IN ('ninguno', 'basico', 'gimnasio')),
  impacto           text NOT NULL CHECK (impacto IN ('bajo', 'alto')),
  al_aire_libre     boolean NOT NULL DEFAULT false,
  contraindicaciones text[] NOT NULL DEFAULT '{}',                             -- condiciones de salud que lo excluyen
  minutos           smallint NOT NULL DEFAULT 5 CHECK (minutos BETWEEN 1 AND 60),
  dosis             text NOT NULL,                                             -- «3 series × 10», «5 min»
  icono             text NOT NULL DEFAULT 'entrenar',
  activo            boolean NOT NULL DEFAULT true
);

CREATE TABLE entrenamiento.rutinas (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id      uuid NOT NULL,
  nombre          text NOT NULL,           -- cifrado (puede decir «bajo impacto»)
  minutos         smallint NOT NULL,
  equipo          text NOT NULL,
  nota            text NOT NULL,           -- cifrado (menciona condiciones de salud)
  sesiones_semana smallint NOT NULL,
  parametros      text NOT NULL,           -- cifrado · JSON con los datos del perfil con los que se generó
  activa          boolean NOT NULL DEFAULT true,
  creado_en       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX rutinas_activa_idx ON entrenamiento.rutinas (usuario_id) WHERE activa;

CREATE TABLE entrenamiento.rutina_ejercicios (
  rutina_id    uuid NOT NULL REFERENCES entrenamiento.rutinas (id) ON DELETE CASCADE,
  dia_semana   smallint NOT NULL CHECK (dia_semana BETWEEN 1 AND 7),          -- 1 lunes … 7 domingo
  orden        smallint NOT NULL,
  ejercicio_id uuid NOT NULL REFERENCES entrenamiento.ejercicios (id),
  dosis        text NOT NULL,
  PRIMARY KEY (rutina_id, dia_semana, orden)
);

-- Una sesión por día: qué ejercicios marcó el usuario y si la terminó.
CREATE TABLE entrenamiento.sesiones_completadas (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id             uuid NOT NULL,
  rutina_id              uuid REFERENCES entrenamiento.rutinas (id) ON DELETE SET NULL,
  fecha                  date NOT NULL,
  ejercicios_completados uuid[] NOT NULL DEFAULT '{}',
  completada             boolean NOT NULL DEFAULT false,
  actualizado_en         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (usuario_id, fecha)
);

-- =====================================================================
-- nutricion · catálogo de alimentos y registro de comidas
-- =====================================================================

CREATE TABLE nutricion.alimentos (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre         text NOT NULL,
  marca          text,
  codigo_barras  text UNIQUE,
  origen         text NOT NULL DEFAULT 'local' CHECK (origen IN ('local', 'openfoodfacts', 'usda')),
  categoria      text NOT NULL DEFAULT 'otros',
  porcion        text NOT NULL,                       -- «1 pieza», «1 taza», «100 g»
  -- Valores por porción
  kcal           numeric(6,1) NOT NULL CHECK (kcal >= 0),
  proteina_g     numeric(5,1) NOT NULL DEFAULT 0 CHECK (proteina_g >= 0),
  carbos_g       numeric(5,1) NOT NULL DEFAULT 0 CHECK (carbos_g >= 0),
  grasa_g        numeric(5,1) NOT NULL DEFAULT 0 CHECK (grasa_g >= 0),
  sustituto_id   uuid REFERENCES nutricion.alimentos (id) ON DELETE SET NULL,   -- opción más ligera
  activo         boolean NOT NULL DEFAULT true,
  creado_en      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alimentos_nombre_idx ON nutricion.alimentos (lower(nombre) text_pattern_ops);

-- Cada registro guarda una copia de los valores para que el historial no cambie si se edita el catálogo.
-- Lo que come cada persona va cifrado; solo quedan a la vista el día y el tiempo de comida.
CREATE TABLE nutricion.registros_comida (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id  uuid NOT NULL,
  fecha       date NOT NULL,
  tiempo      text NOT NULL CHECK (tiempo IN ('desayuno', 'comida', 'cena', 'colacion')),
  alimento_id text,                        -- cifrado · id en nutricion.alimentos (sin llave foránea: delataría el alimento)
  cantidad    text NOT NULL,               -- cifrado · número de porciones
  nombre      text NOT NULL,               -- cifrado
  porcion     text NOT NULL,               -- cifrado
  kcal        text NOT NULL,               -- cifrado
  proteina_g  text NOT NULL,               -- cifrado
  carbos_g    text NOT NULL,               -- cifrado
  grasa_g     text NOT NULL,               -- cifrado
  creado_en   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX registros_usuario_fecha_idx ON nutricion.registros_comida (usuario_id, fecha);

-- =====================================================================
-- fati · planes, suscripciones, cuotas de IA, conversación y configuración
-- =====================================================================

-- La cuota de cada plan vive aquí: el administrador la cambia sin tocar código.
CREATE TABLE fati.planes (
  id                    text PRIMARY KEY CHECK (id IN ('basico', 'fatiMax', 'pro')),
  nombre                text NOT NULL,
  precio_mensual        numeric(8,2),                 -- NULL = gratis
  moneda                text NOT NULL DEFAULT 'MXN',
  cuota_fati            integer NOT NULL CHECK (cuota_fati >= 0),     -- peticiones por mes
  resumen               text NOT NULL,
  beneficios            text[] NOT NULL DEFAULT '{}',
  incluye_profesionista boolean NOT NULL DEFAULT false,
  orden                 smallint NOT NULL DEFAULT 0,
  actualizado_en        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE fati.suscripciones (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id   uuid NOT NULL,
  plan_id      text NOT NULL REFERENCES fati.planes (id),
  estado       text NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa', 'terminada')),
  proveedor    text NOT NULL DEFAULT 'simulado' CHECK (proveedor IN ('simulado', 'stripe', 'revenuecat')),
  referencia   text,
  inicio       timestamptz NOT NULL DEFAULT now(),
  fin          timestamptz
);
CREATE UNIQUE INDEX suscripciones_activa_idx ON fati.suscripciones (usuario_id) WHERE estado = 'activa';

-- Peticiones a Fati por usuario y periodo (mes, 'AAAA-MM').
CREATE TABLE fati.uso_ia (
  usuario_id uuid NOT NULL,
  periodo    char(7) NOT NULL,
  peticiones integer NOT NULL DEFAULT 0 CHECK (peticiones >= 0),
  PRIMARY KEY (usuario_id, periodo)
);

CREATE TABLE fati.mensajes (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id          uuid NOT NULL,
  de                  text NOT NULL CHECK (de IN ('usuario', 'fati')),
  texto               text NOT NULL,                -- cifrado
  basado_en_calculos  boolean NOT NULL DEFAULT false,
  origen              text NOT NULL DEFAULT 'usuario' CHECK (origen IN ('usuario', 'llm', 'reglas', 'sistema')),
  creado_en           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mensajes_usuario_idx ON fati.mensajes (usuario_id, creado_en);

CREATE TABLE fati.configuracion (
  clave          text PRIMARY KEY,
  valor          jsonb NOT NULL,
  descripcion    text NOT NULL DEFAULT '',
  actualizado_en timestamptz NOT NULL DEFAULT now()
);

-- =====================================================================
-- profesionistas · verificación, asignaciones, permisos, mensajes y bitácora
-- =====================================================================

-- Perfil profesional de una cuenta con rol «profesionista». Solo los aprobados reciben usuarios.
CREATE TABLE profesionistas.perfiles (
  usuario_id     uuid PRIMARY KEY,
  especialidad   text CHECK (especialidad IN ('medico', 'nutriologo', 'fisioterapeuta', 'entrenador')),
  cedula         text NOT NULL DEFAULT '',            -- cifrado · cédula profesional o certificación
  descripcion    text NOT NULL DEFAULT '',
  estado         text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aprobado', 'rechazado')),
  motivo_rechazo text,
  revisado_por   uuid,                                -- administrador que aprobó o rechazó
  revisado_en    timestamptz,
  creado_en      timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX perfiles_estado_idx ON profesionistas.perfiles (estado);

-- Cédula o certificación que revisa el administrador. El archivo se guarda cifrado.
CREATE TABLE profesionistas.documentos (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profesionista_id uuid NOT NULL REFERENCES profesionistas.perfiles (usuario_id) ON DELETE CASCADE,
  tipo             text NOT NULL CHECK (tipo IN ('cedula', 'certificacion')),
  nombre_archivo   text NOT NULL,
  tipo_mime        text NOT NULL,
  tamano           integer NOT NULL CHECK (tamano > 0),
  contenido        bytea NOT NULL,                    -- cifrado
  subido_en        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX documentos_profesionista_idx ON profesionistas.documentos (profesionista_id);

-- Un usuario del plan Pro con su profesionista y lo que le autorizó ver.
CREATE TABLE profesionistas.asignaciones (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profesionista_id   uuid NOT NULL REFERENCES profesionistas.perfiles (usuario_id),
  usuario_id         uuid NOT NULL,
  permiso_mediciones boolean NOT NULL DEFAULT false,
  permiso_comidas    boolean NOT NULL DEFAULT false,
  permiso_rutinas    boolean NOT NULL DEFAULT false,
  permiso_fotos      boolean NOT NULL DEFAULT false,
  activa             boolean NOT NULL DEFAULT true,
  creado_en          timestamptz NOT NULL DEFAULT now(),
  terminado_en       timestamptz
);
-- Un usuario solo tiene un profesionista a la vez.
CREATE UNIQUE INDEX asignaciones_usuario_idx ON profesionistas.asignaciones (usuario_id) WHERE activa;
CREATE INDEX asignaciones_profesionista_idx ON profesionistas.asignaciones (profesionista_id) WHERE activa;

CREATE TABLE profesionistas.mensajes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asignacion_id uuid NOT NULL REFERENCES profesionistas.asignaciones (id) ON DELETE CASCADE,
  de            text NOT NULL CHECK (de IN ('usuario', 'profesionista')),
  texto         text NOT NULL,                        -- cifrado
  leido         boolean NOT NULL DEFAULT false,       -- ya lo vio quien lo recibe
  creado_en     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mensajes_asignacion_idx ON profesionistas.mensajes (asignacion_id, creado_en);

-- Bitácora: cada vez que un profesionista consulta o modifica datos de un usuario. Sin datos de salud.
CREATE TABLE profesionistas.accesos (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profesionista_id uuid NOT NULL,
  usuario_id       uuid NOT NULL,
  accion           text NOT NULL CHECK (accion IN ('ver_detalle', 'ajustar_meta', 'recomendar')),
  creado_en        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX accesos_usuario_idx ON profesionistas.accesos (usuario_id, creado_en);
CREATE INDEX accesos_profesionista_idx ON profesionistas.accesos (profesionista_id, creado_en);
