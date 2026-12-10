-- =============================================================================
-- 11. Carga masiva de datos de RRHH (requisito: >= 100 registros en una tabla crítica)
-- =============================================================================
-- Tabla crítica: rrhh.empleado (maestro del que dependen contratos, ausencias,
-- liquidaciones, usuarios y las APIs que consumen los demás módulos del ERP).
--
-- Carga 120 empleados con historia coherente para que los KPIs tengan datos reales:
--   * 120 empleados (rrhh.empleado), ingresos repartidos entre 2023-01 y 2026-11.
--   * 120 contratos (rrhh.contrato) + su cargo (rrhh.contrato_cargo).
--   * 18 egresos: desvinculación finalizada, contrato finalizado y empleado inactivo.
--   * ~170 solicitudes de ausencia históricas y algunas pendientes (rrhh.solicitud_ausencia).
--   * 60 postulantes (rrhh.postulante) con estados del embudo de selección.
--
-- Impacto en otros módulos: los empleados cargados NO tienen rrhh.usuario ni
-- rrhh.empleado_rol, por lo que no aparecen en /hr/modules/{modulo}/users ni pueden
-- iniciar sesión. No se crean liquidaciones, así Finanzas no recibe pagos ficticios.
--
-- Marca de la carga: todos los correos usan el dominio @carga.lesgo.cl.
-- Para revertir: sql/11b_revertir_carga_masiva.sql
--
-- Idempotente: si la carga ya existe, no inserta nada. Es determinista (no usa random()).
-- =============================================================================

BEGIN;

DO $$
DECLARE
  ya_cargado INT;
  cargos_operativos INT[];
  cargos_jefatura INT[];
  nombres_cargo TEXT[];
BEGIN
  SELECT count(*) INTO ya_cargado FROM rrhh.empleado WHERE email LIKE '%@carga.lesgo.cl';
  IF ya_cargado > 0 THEN
    RAISE NOTICE 'Carga masiva ya aplicada (% empleados). No se inserta nada.', ya_cargado;
    RETURN;
  END IF;

  -- ---------------------------------------------------------------------------
  -- 1. Empleados
  -- ---------------------------------------------------------------------------
  -- RUT: cuerpos 30.000.001 a 30.000.120 (rango sin colisiones con la plantilla actual)
  -- con dígito verificador válido (módulo 11).
  CREATE TEMP TABLE carga_emp ON COMMIT DROP AS
  WITH base AS (
    SELECT g AS n,
           (30000000 + g) AS cuerpo,
           (ARRAY['Sofía','Martín','Isidora','Benjamín','Florencia','Vicente','Catalina','Agustín',
                  'Emilia','Joaquín','Josefa','Cristóbal','Fernanda','Maximiliano','Trinidad','Gaspar',
                  'Amanda','Lucas','Renata','Diego'])[1 + (g * 7) % 20] AS nombre,
           (ARRAY['González','Muñoz','Rojas','Díaz','Pérez','Soto','Contreras','Silva','Martínez',
                  'Sepúlveda','Morales','Rodríguez','López','Fuentes','Hernández','Torres','Araya',
                  'Flores','Espinoza','Valenzuela','Castillo','Tapia','Reyes','Gutiérrez'])[1 + (g * 11) % 24] AS apellido,
           -- Ingresos repartidos en 47 meses (2023-01 .. 2026-11)
           (date '2023-01-02' + ((g - 1) % 47) * interval '1 month' + ((g * 5) % 25) * interval '1 day')::date AS fecha_ingreso,
           (date '1975-01-01' + ((g * 131) % 9000) * interval '1 day')::date AS fecha_nacimiento
    FROM generate_series(1, 120) g
  ),
  dv AS (
    SELECT b.*,
      (SELECT 11 - (sum(substr(lpad(b.cuerpo::text, 8, '0'), 9 - i, 1)::int * (2 + (i - 1) % 6)) % 11)
       FROM generate_series(1, 8) i) AS dv_num
    FROM base b
  )
  SELECT n, nombre, apellido, fecha_ingreso, fecha_nacimiento,
         cuerpo::text || '-' || CASE dv_num WHEN 11 THEN '0' WHEN 10 THEN 'K' ELSE dv_num::text END AS rut,
         lower(translate(nombre || '.' || apellido, 'áéíóúñÁÉÍÓÚÑ', 'aeiounAEIOUN')) || '.' || n || '@carga.lesgo.cl' AS email,
         -- Egresos: 18 empleados (cada 6.º y 7.º de los ingresados antes de 2026)
         (n % 6 = 0 AND n <= 108) AS egresa
  FROM dv;

  CREATE TEMP TABLE carga_ids (n INT PRIMARY KEY, id_empleado INT NOT NULL) ON COMMIT DROP;

  WITH ins AS (
    INSERT INTO rrhh.empleado (rut, nombre, apellido, fecha_nacimiento, email, telefono, direccion, fecha_ingreso, estado)
    SELECT rut, nombre, apellido, fecha_nacimiento, email,
           '+5699' || lpad((1000000 + n * 7919 % 8999999)::text, 7, '0'),
           (ARRAY['Av. Angamos','Av. Brasil','Calle Prat','Av. Grecia','Calle Sucre','Av. Argentina'])[1 + n % 6] || ' ' || (100 + n * 13 % 2900) || ', Antofagasta',
           fecha_ingreso,
           CASE WHEN egresa THEN 'inactivo' ELSE 'activo' END
    FROM carga_emp ORDER BY n
    RETURNING id_empleado, email
  )
  INSERT INTO carga_ids (n, id_empleado)
  SELECT c.n, ins.id_empleado FROM ins JOIN carga_emp c USING (email);

  -- ---------------------------------------------------------------------------
  -- 2. Contratos + cargo
  -- ---------------------------------------------------------------------------
  -- Distribución por departamento según el catálogo existente de cargos:
  -- 1 de cada 15 empleados ocupa una jefatura; el resto, un cargo operativo.
  SELECT array_agg(id_cargo ORDER BY id_cargo) INTO cargos_operativos
  FROM rrhh.cargo WHERE nombre NOT ILIKE 'Jefe%' AND nombre NOT ILIKE 'Desarrollador%';
  SELECT array_agg(id_cargo ORDER BY id_cargo) INTO cargos_jefatura
  FROM rrhh.cargo WHERE nombre ILIKE 'Jefe%';
  SELECT array_agg(nombre ORDER BY id_cargo) INTO nombres_cargo FROM rrhh.cargo;
  IF cargos_operativos IS NULL OR cargos_jefatura IS NULL THEN
    RAISE EXCEPTION 'El catálogo rrhh.cargo no tiene cargos operativos y de jefatura';
  END IF;

  CREATE TEMP TABLE carga_contrato ON COMMIT DROP AS
  SELECT c.n, i.id_empleado, c.fecha_ingreso, c.egresa,
         CASE WHEN c.n % 15 = 0
              THEN cargos_jefatura[1 + (c.n / 15) % array_length(cargos_jefatura, 1)]
              ELSE cargos_operativos[1 + c.n % array_length(cargos_operativos, 1)] END AS id_cargo,
         CASE WHEN c.n % 4 = 0 THEN 'Plazo Fijo' ELSE 'Indefinido' END AS tipo_contrato,
         CASE WHEN c.n % 9 = 0 THEN 'Parcial 30 hrs' ELSE 'Completa 44 hrs' END AS jornada,
         -- Sueldo base entre 600.000 y 2.400.000 CLP, redondeado a miles
         (CASE WHEN c.n % 15 = 0 THEN 1900000 + (c.n % 4) * 150000 ELSE 600000 + (c.n * 7 % 25) * 40000 END)::numeric(10,2) AS sueldo_base,
         -- Fecha de egreso de quienes salen: entre 8 y 30 meses después del ingreso, siempre antes de hoy
         GREATEST(LEAST((c.fecha_ingreso + (8 + c.n % 23) * interval '1 month')::date, date '2026-11-28'),
                  c.fecha_ingreso + 30) AS fecha_egreso
  FROM carga_emp c
  JOIN carga_ids i USING (n);

  CREATE TEMP TABLE carga_contrato_ids (n INT PRIMARY KEY, id_contrato INT NOT NULL) ON COMMIT DROP;

  WITH ins AS (
    INSERT INTO rrhh.contrato (id_empleado, fecha_inicio, fecha_fin, tipo_contrato, sueldo_base, jornada, periodo_pago, estado)
    SELECT id_empleado, fecha_ingreso,
           CASE WHEN egresa THEN fecha_egreso
                WHEN tipo_contrato = 'Plazo Fijo' THEN (date '2027-01-31' + (n % 10) * interval '1 month')::date
                ELSE NULL END,
           tipo_contrato, sueldo_base, jornada, 'Mensual',
           CASE WHEN egresa THEN 'finalizado' ELSE 'activo' END
    FROM carga_contrato ORDER BY n
    RETURNING id_contrato, id_empleado
  )
  INSERT INTO carga_contrato_ids (n, id_contrato)
  SELECT c.n, ins.id_contrato FROM ins JOIN carga_contrato c USING (id_empleado);

  INSERT INTO rrhh.contrato_cargo (id_contrato, id_cargo)
  SELECT ci.id_contrato, c.id_cargo FROM carga_contrato c JOIN carga_contrato_ids ci USING (n);

  -- ---------------------------------------------------------------------------
  -- 3. Desvinculaciones de quienes egresaron
  -- ---------------------------------------------------------------------------
  INSERT INTO rrhh.desvinculacion (id_empleado, id_contrato, motivo, fecha_efectiva, estado, observaciones, creado_por)
  SELECT c.id_empleado, ci.id_contrato,
         (ARRAY['Renuncia','Renuncia','Necesidades de la empresa','Mutuo acuerdo','Vencimiento del plazo convenido'])[1 + c.n % 5],
         c.fecha_egreso, 'Finalizado', 'Carga histórica para indicadores', 1
  FROM carga_contrato c JOIN carga_contrato_ids ci USING (n)
  WHERE c.egresa;

  -- ---------------------------------------------------------------------------
  -- 4. Solicitudes de ausencia (historia de 2025-01 a hoy + pendientes)
  -- ---------------------------------------------------------------------------
  -- Cada empleado genera 1 o 2 solicitudes dentro de su período de vigencia.
  INSERT INTO rrhh.solicitud_ausencia
    (id_empleado, id_tipo_ausencia, fecha_inicio, fecha_fin, dias_solicitados, motivo, estado,
     fecha_solicitud, decision_aplicada_por, fecha_decision, motivo_rechazo)
  SELECT s.id_empleado, t.id_tipo_ausencia, s.inicio, s.inicio + (s.duracion - 1), s.duracion,
         'Carga histórica para indicadores',
         s.estado,
         (s.inicio - (3 + s.k % 6) * interval '1 day'),
         CASE WHEN s.estado = 'pendiente' THEN NULL ELSE 1 END,
         CASE WHEN s.estado = 'pendiente' THEN NULL
              ELSE (s.inicio - (3 + s.k % 6) * interval '1 day') + (1 + s.k % 4) * interval '1 day' + interval '10 hours' END,
         CASE WHEN s.estado = 'rechazada' THEN 'Dotación insuficiente en el período' END
  FROM (
    SELECT c.id_empleado, c.n * 10 + j AS k,
           (ARRAY['Licencia Médica','Vacaciones','Permiso Administrativo','Licencia Médica','Vacaciones',
                  'Ausencia por Cita Médica','Licencia Médica','Permiso por Fallecimiento'])[1 + (c.n + j * 3) % 8] AS tipo,
           CASE WHEN (c.n + j) % 13 = 0 THEN 'pendiente'
                WHEN (c.n + j) % 7 = 0 THEN 'rechazada'
                ELSE 'finalizada' END AS estado,
           CASE WHEN (c.n + j) % 13 = 0 THEN 1 + (c.n % 3)
                ELSE 1 + (c.n * 3 + j) % 7 END AS duracion,
           CASE WHEN (c.n + j) % 13 = 0
                -- Pendientes: en el futuro cercano
                THEN date '2026-12-15' + ((c.n + j) % 40)
                -- Históricas: repartidas entre 2025-01-06 y 2026-11-24
                ELSE date '2025-01-06' + ((c.n * 53 + j * 97) % 688)
                END AS inicio,
           c.fecha_ingreso,
           c.fecha_egreso, c.egresa
    FROM carga_contrato c
    CROSS JOIN generate_series(0, 1) j
    WHERE j = 0 OR c.n % 3 <> 0
  ) s
  JOIN rrhh.tipo_ausencia t ON t.nombre = s.tipo
  WHERE (s.estado = 'pendiente' AND NOT s.egresa)
     OR (s.estado <> 'pendiente'
         AND s.inicio >= s.fecha_ingreso + 30
         AND s.inicio + s.duracion < date '2026-12-01'
         AND (NOT s.egresa OR s.inicio + s.duracion < s.fecha_egreso));

  -- ---------------------------------------------------------------------------
  -- 5. Postulantes (embudo de selección)
  -- ---------------------------------------------------------------------------
  INSERT INTO rrhh.postulante (nombre, apellido, email, telefono, cargo_postulado, fecha_postulacion, estado, observaciones)
  SELECT (ARRAY['Paula','Tomás','Javiera','Felipe','Antonia','Ignacio','Valentina','Matías','Constanza','Nicolás'])[1 + g % 10],
         (ARRAY['Vargas','Carrasco','Cortés','Núñez','Bravo','Olivares','Saavedra','Pizarro'])[1 + (g * 3) % 8],
         'postulante.' || g || '@carga.lesgo.cl',
         '+5698' || lpad((2000000 + g * 6131 % 7999999)::text, 7, '0'),
         nombres_cargo[1 + g % array_length(nombres_cargo, 1)],
         (date '2026-01-05' + ((g * 5) % 330) * interval '1 day')::date,
         (ARRAY['Recibido','En revisión','En revisión','Entrevista','Entrevista','Rechazado','Rechazado','Rechazado','Seleccionado','Recibido'])[1 + g % 10],
         'Carga histórica para indicadores'
  FROM generate_series(1, 60) g;

  INSERT INTO rrhh.auditoria (id_empleado_actor, accion, entidad, id_registro, valor_nuevo)
  VALUES (1, 'INSERT', 'carga_masiva', '11_carga_masiva_empleados.sql',
          jsonb_build_object('empleados', 120, 'marca', '@carga.lesgo.cl',
                             'motivo', 'Carga de datos para KPIs y dashboard Power BI'));

  RAISE NOTICE 'Carga masiva aplicada: 120 empleados con contratos, ausencias, desvinculaciones y 60 postulantes.';
END $$;

COMMIT;
