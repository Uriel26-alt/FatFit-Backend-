-- =====================================================================
-- FatFit · Cuentas de prueba. SOLO para desarrollo y demostraciones:
-- las contraseñas son públicas. No lo ejecutes en un entorno real.
--
-- Los datos de salud se insertan aquí en texto plano; cada servicio los
-- cifra la primera vez que arranca (cifrarPendientes en libs/comun).
-- =====================================================================

-- ---------- Cuentas de prueba (solo para desarrollo) ----------
--   admin@fatfit.mx / Admin1234      (administrador)
--   ana@fatfit.mx   / Ana12345       (usuaria de ejemplo del front, plan Básico)
--   laura@fatfit.mx / Laura1234      (nutrióloga ya verificada)
--   carlos@fatfit.mx / Carlos1234    (usuario del plan Pro asignado a Laura)
--   pedro@fatfit.mx / Pedro1234      (entrenador con la verificación pendiente)
INSERT INTO auth.usuarios (id, nombre, correo, contrasena_hash, rol) VALUES
('00000000-0000-4000-8000-000000000001', 'Administrador FatFit', 'admin@fatfit.mx', crypt('Admin1234', gen_salt('bf', 10)), 'admin'),
('00000000-0000-4000-8000-000000000002', 'Ana Rodríguez',        'ana@fatfit.mx',   crypt('Ana12345',  gen_salt('bf', 10)), 'usuario'),
('00000000-0000-4000-8000-000000000003', 'Laura Méndez',         'laura@fatfit.mx', crypt('Laura1234', gen_salt('bf', 10)), 'profesionista'),
('00000000-0000-4000-8000-000000000004', 'Carlos Pérez',         'carlos@fatfit.mx', crypt('Carlos1234', gen_salt('bf', 10)), 'usuario'),
('00000000-0000-4000-8000-000000000005', 'Pedro Salinas',        'pedro@fatfit.mx', crypt('Pedro1234', gen_salt('bf', 10)), 'profesionista');

INSERT INTO auth.consentimientos (usuario_id, tipo, version)
SELECT id, tipo, '2026-11' FROM auth.usuarios CROSS JOIN (VALUES ('terminos'), ('datos_salud')) AS t (tipo) WHERE rol <> 'admin';

INSERT INTO salud.perfiles_salud (usuario_id, edad, sexo, altura_cm, peso_inicial_kg, nivel_actividad, objetivo, lugar, minutos, condiciones, alimentos) VALUES
('00000000-0000-4000-8000-000000000002', '34', 'mujer',  '165', '82', 'ligero',     'bajar', 'casa', 30, '["rodilla"]', '["Tortillas","Refresco","Pollo","Frijoles"]'),
('00000000-0000-4000-8000-000000000004', '41', 'hombre', '174', '96', 'sedentario', 'bajar', 'casa', 30, '[]',          '["Tacos","Refresco","Pan dulce"]');

INSERT INTO salud.mediciones (usuario_id, fecha, peso_kg)
SELECT '00000000-0000-4000-8000-000000000002', current_date - (7 * (8 - n))::int, kg::text
FROM unnest(ARRAY[82.0, 81.6, 81.3, 80.9, 80.6, 80.2, 79.9, 79.6]) WITH ORDINALITY AS t (kg, n);
INSERT INTO salud.mediciones (usuario_id, fecha, peso_kg)
SELECT '00000000-0000-4000-8000-000000000004', current_date - (7 * (4 - n))::int, kg::text
FROM unnest(ARRAY[96.0, 95.8, 95.6, 95.4]) WITH ORDINALITY AS t (kg, n);

INSERT INTO fati.suscripciones (usuario_id, plan_id) VALUES
('00000000-0000-4000-8000-000000000002', 'basico'),
('00000000-0000-4000-8000-000000000004', 'pro');

-- ---------- Profesionistas ----------
INSERT INTO profesionistas.perfiles (usuario_id, especialidad, cedula, descripcion, estado, revisado_por, revisado_en) VALUES
('00000000-0000-4000-8000-000000000003', 'nutriologo', '12345678', 'Nutrióloga con enfoque en hábitos sostenibles y alimentación mexicana.', 'aprobado', '00000000-0000-4000-8000-000000000001', now()),
('00000000-0000-4000-8000-000000000005', 'entrenador', 'CERT-55021', 'Entrenador de fuerza para principiantes.', 'pendiente', NULL, NULL);

-- Carlos comparte con Laura su peso, comidas y rutinas (no sus fotos).
INSERT INTO profesionistas.asignaciones (id, profesionista_id, usuario_id, permiso_mediciones, permiso_comidas, permiso_rutinas) VALUES
('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000004', true, true, true);

INSERT INTO profesionistas.mensajes (asignacion_id, de, texto) VALUES
('00000000-0000-4000-8000-0000000000a1', 'usuario', 'Esta semana no pude entrenar por el trabajo. ¿Puedo hacer la rutina en 15 minutos?');

INSERT INTO salud.recomendaciones (usuario_id, origen, tipo, texto, autor_id, firma) VALUES
('00000000-0000-4000-8000-000000000004', 'profesionista', 'alimentacion',
 'Cambia el refresco de la comida por agua natural o mineral con limón. Los días de entrenamiento agrega una colación con proteína.',
 '00000000-0000-4000-8000-000000000003', '{"nombre":"Laura Méndez","especialidad":"nutriologo","cedula":"12345678"}');
