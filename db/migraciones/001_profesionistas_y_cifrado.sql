-- =====================================================================
-- FatFit · Migración 001: servicio de profesionistas y cifrado de datos
--
-- Para una base que YA tiene datos (creada con el esquema anterior).
-- No borra nada: cambia el tipo de las columnas que ahora van cifradas,
-- pasa las condiciones de salud al perfil y crea el esquema profesionistas.
--
--   npm run db:migrar        (o: psql "$DATABASE_URL" -f db/migraciones/001_profesionistas_y_cifrado.sql)
--
-- Los valores quedan en texto plano hasta el siguiente arranque: cada
-- servicio cifra lo pendiente al iniciar (necesita CLAVE_CIFRADO en .env).
-- Si algo falla no se aplica nada (todo va en una transacción).
-- Una base nueva no la necesita: db/01_esquema.sql ya trae todo.
-- =====================================================================

BEGIN;

-- ---------- salud ----------
ALTER TABLE salud.perfiles_salud
  DROP CONSTRAINT IF EXISTS perfiles_salud_edad_check,
  DROP CONSTRAINT IF EXISTS perfiles_salud_sexo_check,
  DROP CONSTRAINT IF EXISTS perfiles_salud_altura_cm_check,
  DROP CONSTRAINT IF EXISTS perfiles_salud_peso_inicial_kg_check,
  DROP CONSTRAINT IF EXISTS perfiles_salud_nivel_actividad_check,
  DROP CONSTRAINT IF EXISTS perfiles_salud_objetivo_check,
  ALTER COLUMN alimentos DROP DEFAULT;
ALTER TABLE salud.perfiles_salud
  ALTER COLUMN edad TYPE text USING edad::text,
  ALTER COLUMN altura_cm TYPE text USING altura_cm::text,
  ALTER COLUMN peso_inicial_kg TYPE text USING peso_inicial_kg::text,
  ALTER COLUMN alimentos TYPE text USING to_json(alimentos)::text,
  ALTER COLUMN alimentos SET DEFAULT '[]',
  ADD COLUMN condiciones text NOT NULL DEFAULT '[]',
  ADD COLUMN meta_profesional text,
  ADD COLUMN meta_profesional_por uuid;

-- Las condiciones dejan de ser una tabla aparte (no se podían cifrar siendo llave primaria).
UPDATE salud.perfiles_salud p
   SET condiciones = (SELECT json_agg(c.condicion ORDER BY c.condicion)::text FROM salud.condiciones_salud c WHERE c.usuario_id = p.usuario_id)
 WHERE EXISTS (SELECT 1 FROM salud.condiciones_salud c WHERE c.usuario_id = p.usuario_id);
DROP TABLE salud.condiciones_salud;

ALTER TABLE salud.mediciones DROP CONSTRAINT IF EXISTS mediciones_peso_kg_check;
ALTER TABLE salud.mediciones ALTER COLUMN peso_kg TYPE text USING peso_kg::text;

ALTER TABLE salud.recomendaciones ADD COLUMN autor_id uuid, ADD COLUMN firma text;
CREATE INDEX recomendaciones_autor_idx ON salud.recomendaciones (usuario_id, autor_id) WHERE origen = 'profesionista';

-- ---------- entrenamiento ----------
ALTER TABLE entrenamiento.rutinas ALTER COLUMN parametros TYPE text USING parametros::text;

-- ---------- nutricion ----------
ALTER TABLE nutricion.registros_comida
  DROP CONSTRAINT IF EXISTS registros_comida_alimento_id_fkey,
  DROP CONSTRAINT IF EXISTS registros_comida_cantidad_check,
  ALTER COLUMN cantidad DROP DEFAULT;
ALTER TABLE nutricion.registros_comida
  ALTER COLUMN alimento_id TYPE text USING alimento_id::text,
  ALTER COLUMN cantidad TYPE text USING cantidad::text,
  ALTER COLUMN kcal TYPE text USING kcal::text,
  ALTER COLUMN proteina_g TYPE text USING proteina_g::text,
  ALTER COLUMN carbos_g TYPE text USING carbos_g::text,
  ALTER COLUMN grasa_g TYPE text USING grasa_g::text;

-- ---------- profesionistas (igual que en db/01_esquema.sql) ----------
CREATE SCHEMA profesionistas;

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

COMMIT;
