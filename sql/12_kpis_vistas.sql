-- =============================================================================
-- 12. KPIs de RRHH: catálogo de indicadores + vistas para la app y Power BI
-- =============================================================================
-- * rrhh.kpi_definicion          catálogo de KPIs (fórmula, meta, nivel táctico/estratégico)
-- * rrhh.vw_kpi_valores          valor actual de cada KPI vs. su meta (tarjetas)
-- * rrhh.vw_kpi_empleado         dimensión de empleados (departamento, antigüedad, egreso)
-- * rrhh.vw_kpi_dotacion_mensual dotación, ingresos, egresos y costo de nómina por mes y depto.
-- * rrhh.vw_kpi_ausentismo_mensual días hábiles de ausencia por mes, depto. y tipo
-- * rrhh.vw_kpi_solicitudes      una fila por solicitud de ausencia con su tiempo de respuesta
-- * rrhh.vw_kpi_postulantes      embudo de selección
-- * rrhh.vw_kpi_contratos_por_vencer contratos activos que vencen en los próximos 90 días
--
-- Reglas comunes:
--   * Fecha de referencia: hoy en America/Santiago.
--   * Departamento de un empleado: el del cargo de su contrato más reciente.
--   * Fecha de egreso: desvinculación finalizada; si no hay, fin del último contrato.
--   * Días hábiles: lunes a viernes (no descuenta feriados).
--   * Ausentismo: licencias y permisos aprobados, en curso o finalizados. Excluye vacaciones.
-- Script idempotente: puede ejecutarse de nuevo para actualizar fórmulas y metas.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS rrhh.kpi_definicion (
  codigo        VARCHAR(40) PRIMARY KEY,
  nombre        VARCHAR(120) NOT NULL,
  nivel         VARCHAR(20)  NOT NULL CHECK (nivel IN ('estrategico', 'tactico')),
  descripcion   VARCHAR(500) NOT NULL,
  formula       VARCHAR(500) NOT NULL,
  unidad        VARCHAR(20)  NOT NULL CHECK (unidad IN ('personas', 'porcentaje', 'clp', 'dias', 'anios', 'cantidad', 'horas')),
  meta          NUMERIC(14,2),
  sentido       VARCHAR(20)  NOT NULL CHECK (sentido IN ('menor_mejor', 'mayor_mejor', 'informativo')),
  frecuencia    VARCHAR(20)  NOT NULL CHECK (frecuencia IN ('diaria', 'mensual', 'anual')),
  fuente        VARCHAR(200) NOT NULL,
  orden         INT NOT NULL DEFAULT 0
);

INSERT INTO rrhh.kpi_definicion (codigo, nombre, nivel, descripcion, formula, unidad, meta, sentido, frecuencia, fuente, orden) VALUES
  -- Estratégicos: visión de gerencia, tendencia anual
  ('DOTACION_ACTIVA', 'Dotación activa', 'estrategico',
   'Personas con estado activo en la plantilla a la fecha.',
   'COUNT(empleado) WHERE estado = activo', 'personas', NULL, 'informativo', 'mensual',
   'rrhh.empleado', 10),
  ('ROTACION_ANUAL', 'Tasa de rotación anual', 'estrategico',
   'Porcentaje de la dotación que egresó en los últimos 12 meses.',
   'egresos últimos 12 meses / dotación promedio (inicio y fin del período) × 100', 'porcentaje', 15, 'menor_mejor', 'mensual',
   'rrhh.empleado, rrhh.desvinculacion, rrhh.contrato', 20),
  ('RETENCION_NUEVOS', 'Retención de nuevos ingresos', 'estrategico',
   'Porcentaje de las personas que ingresaron en los últimos 12 meses y siguen activas.',
   'ingresos últimos 12 meses que siguen activos / ingresos últimos 12 meses × 100', 'porcentaje', 85, 'mayor_mejor', 'mensual',
   'rrhh.empleado', 30),
  ('COSTO_NOMINA_MENSUAL', 'Costo de nómina mensual', 'estrategico',
   'Suma de los sueldos base de los contratos activos.',
   'SUM(contrato.sueldo_base) WHERE contrato.estado = activo', 'clp', NULL, 'informativo', 'mensual',
   'rrhh.contrato', 40),
  ('SUELDO_PROMEDIO', 'Sueldo base promedio', 'estrategico',
   'Sueldo base promedio de los contratos activos.',
   'AVG(contrato.sueldo_base) WHERE contrato.estado = activo', 'clp', NULL, 'informativo', 'mensual',
   'rrhh.contrato', 50),
  ('ANTIGUEDAD_PROMEDIO', 'Antigüedad promedio', 'estrategico',
   'Años promedio desde la fecha de ingreso de la dotación activa.',
   'AVG(hoy - empleado.fecha_ingreso) / 365.25 WHERE estado = activo', 'anios', 2, 'mayor_mejor', 'mensual',
   'rrhh.empleado', 60),
  ('EFECTIVIDAD_SELECCION', 'Efectividad de selección', 'estrategico',
   'Porcentaje de los procesos de postulación cerrados que terminaron en selección o contratación.',
   'postulantes (Seleccionado + Contratado) / postulantes (Seleccionado + Contratado + Rechazado) × 100', 'porcentaje', 20, 'mayor_mejor', 'mensual',
   'rrhh.postulante', 70),
  -- Tácticos: operación del área de RRHH, mes a mes
  ('AUSENTISMO_MES', 'Tasa de ausentismo (último mes cerrado)', 'tactico',
   'Días hábiles perdidos por licencias y permisos respecto de los días hábiles disponibles de la dotación.',
   'días hábiles de ausencia (sin vacaciones) / (dotación × días hábiles del mes) × 100', 'porcentaje', 3, 'menor_mejor', 'mensual',
   'rrhh.solicitud_ausencia, rrhh.tipo_ausencia, rrhh.empleado', 110),
  ('SOLICITUDES_PENDIENTES', 'Solicitudes pendientes', 'tactico',
   'Solicitudes de vacaciones, licencias y permisos que esperan decisión.',
   'COUNT(solicitud_ausencia) WHERE estado = pendiente', 'cantidad', 10, 'menor_mejor', 'diaria',
   'rrhh.solicitud_ausencia', 120),
  ('TIEMPO_RESPUESTA', 'Tiempo promedio de respuesta', 'tactico',
   'Días promedio entre que se ingresa una solicitud y RRHH la aprueba o rechaza (últimos 90 días).',
   'AVG(fecha_decision - fecha_solicitud) en días, decisiones de los últimos 90 días', 'dias', 2, 'menor_mejor', 'mensual',
   'rrhh.solicitud_ausencia', 130),
  ('TASA_APROBACION', 'Tasa de aprobación de solicitudes', 'tactico',
   'Porcentaje de solicitudes aprobadas sobre las resueltas en los últimos 90 días.',
   'aprobadas (aprobada, en_curso, finalizada) / (aprobadas + rechazadas) × 100', 'porcentaje', 80, 'mayor_mejor', 'mensual',
   'rrhh.solicitud_ausencia', 140),
  ('CONTRATOS_POR_VENCER', 'Contratos por vencer (30 días)', 'tactico',
   'Contratos activos cuya fecha de término cae en los próximos 30 días.',
   'COUNT(contrato) WHERE estado = activo AND fecha_fin ENTRE hoy Y hoy + 30', 'cantidad', 5, 'menor_mejor', 'diaria',
   'rrhh.contrato', 150),
  ('POSTULANTES_EN_PROCESO', 'Postulantes en proceso', 'tactico',
   'Postulantes recibidos, en revisión o en etapa de entrevista.',
   'COUNT(postulante) WHERE estado IN (Recibido, En revisión, Entrevista)', 'cantidad', NULL, 'informativo', 'diaria',
   'rrhh.postulante', 160),
  ('LIQUIDACIONES_PENDIENTES', 'Liquidaciones pendientes de aprobación', 'tactico',
   'Liquidaciones que RRHH aún no aprueba ni rechaza antes de enviarlas a Finanzas.',
   'COUNT(liquidacion) WHERE estado_aprobacion = pendiente', 'cantidad', 0, 'menor_mejor', 'diaria',
   'rrhh.liquidacion', 170),
  ('HORAS_EXTRA_MES', 'Horas extra (último mes cerrado)', 'tactico',
   'Total de horas extra trabajadas en el último mes cerrado.',
   'SUM(hora_extra.horas) del último mes cerrado', 'horas', NULL, 'informativo', 'mensual',
   'rrhh.hora_extra', 180)
ON CONFLICT (codigo) DO UPDATE SET
  nombre = EXCLUDED.nombre, nivel = EXCLUDED.nivel, descripcion = EXCLUDED.descripcion,
  formula = EXCLUDED.formula, unidad = EXCLUDED.unidad, meta = EXCLUDED.meta,
  sentido = EXCLUDED.sentido, frecuencia = EXCLUDED.frecuencia, fuente = EXCLUDED.fuente,
  orden = EXCLUDED.orden;

-- Días hábiles (lunes a viernes) entre dos fechas, ambas inclusive.
CREATE OR REPLACE FUNCTION rrhh.dias_habiles(desde DATE, hasta DATE) RETURNS INT
LANGUAGE sql IMMUTABLE AS $$
  SELECT count(*)::int FROM generate_series(desde, hasta, interval '1 day') d
  WHERE extract(isodow FROM d) < 6
$$;

-- Se eliminan en orden inverso de dependencia para poder cambiar columnas.
DROP VIEW IF EXISTS rrhh.vw_kpi_valores;
DROP VIEW IF EXISTS rrhh.vw_kpi_contratos_por_vencer;
DROP VIEW IF EXISTS rrhh.vw_kpi_postulantes;
DROP VIEW IF EXISTS rrhh.vw_kpi_solicitudes;
DROP VIEW IF EXISTS rrhh.vw_kpi_ausentismo_mensual;
DROP VIEW IF EXISTS rrhh.vw_kpi_dotacion_mensual;
DROP VIEW IF EXISTS rrhh.vw_kpi_mes;
DROP VIEW IF EXISTS rrhh.vw_kpi_empleado;

-- -----------------------------------------------------------------------------
-- Dimensión empleado
-- -----------------------------------------------------------------------------
CREATE VIEW rrhh.vw_kpi_empleado AS
WITH ref AS (SELECT (now() AT TIME ZONE 'America/Santiago')::date AS hoy),
ultimo_contrato AS (
  SELECT DISTINCT ON (c.id_empleado)
         c.id_empleado, c.id_contrato, c.tipo_contrato, c.jornada, c.sueldo_base, c.fecha_fin, c.estado
  FROM rrhh.contrato c
  ORDER BY c.id_empleado, c.fecha_inicio DESC, c.id_contrato DESC
),
cargo_contrato AS (
  SELECT DISTINCT ON (cc.id_contrato) cc.id_contrato, ca.nombre AS cargo, d.nombre AS departamento
  FROM rrhh.contrato_cargo cc
  JOIN rrhh.cargo ca USING (id_cargo)
  JOIN rrhh.departamento d USING (id_departamento)
  ORDER BY cc.id_contrato, ca.id_cargo
),
egreso AS (
  SELECT id_empleado, max(fecha_efectiva) AS fecha
  FROM rrhh.desvinculacion WHERE estado = 'Finalizado'
  GROUP BY id_empleado
)
SELECT e.id_empleado,
       e.rut,
       e.nombre || ' ' || e.apellido AS nombre_completo,
       COALESCE(cc.departamento, 'Por asignar') AS departamento,
       COALESCE(cc.cargo, 'Por asignar') AS cargo,
       uc.tipo_contrato,
       uc.jornada,
       CASE WHEN uc.estado = 'activo' THEN uc.sueldo_base END AS sueldo_base_vigente,
       e.fecha_ingreso,
       CASE WHEN e.estado = 'inactivo' THEN COALESCE(eg.fecha, uc.fecha_fin, ref.hoy) END AS fecha_egreso,
       e.estado,
       round(((CASE WHEN e.estado = 'inactivo' THEN COALESCE(eg.fecha, uc.fecha_fin, ref.hoy) ELSE ref.hoy END)
              - e.fecha_ingreso) / 365.25, 2) AS antiguedad_anios,
       CASE
         WHEN e.fecha_ingreso > ref.hoy THEN 'Por ingresar'
         WHEN ref.hoy - e.fecha_ingreso < 365 THEN '< 1 año'
         WHEN ref.hoy - e.fecha_ingreso < 3 * 365 THEN '1 a 3 años'
         WHEN ref.hoy - e.fecha_ingreso < 5 * 365 THEN '3 a 5 años'
         ELSE '5 años o más'
       END AS tramo_antiguedad,
       e.email LIKE '%@carga.lesgo.cl' AS es_carga_masiva
FROM rrhh.empleado e
CROSS JOIN ref
LEFT JOIN ultimo_contrato uc ON uc.id_empleado = e.id_empleado
LEFT JOIN cargo_contrato cc ON cc.id_contrato = uc.id_contrato
LEFT JOIN egreso eg ON eg.id_empleado = e.id_empleado;

-- -----------------------------------------------------------------------------
-- Calendario mensual (desde el primer ingreso hasta el mes actual)
-- -----------------------------------------------------------------------------
CREATE VIEW rrhh.vw_kpi_mes AS
WITH ref AS (SELECT (now() AT TIME ZONE 'America/Santiago')::date AS hoy)
SELECT m::date AS mes,
       (m + interval '1 month - 1 day')::date AS fin_mes,
       to_char(m, 'YYYY-MM') AS periodo,
       rrhh.dias_habiles(m::date, (m + interval '1 month - 1 day')::date) AS dias_habiles,
       (m + interval '1 month - 1 day')::date < ref.hoy AS cerrado
FROM ref,
     generate_series(
       date_trunc('month', LEAST((SELECT min(fecha_ingreso) FROM rrhh.empleado), (SELECT hoy FROM ref) - 365)),
       date_trunc('month', (SELECT hoy FROM ref)),
       interval '1 month') m;

-- -----------------------------------------------------------------------------
-- Dotación, movimientos y costo por mes y departamento
-- -----------------------------------------------------------------------------
CREATE VIEW rrhh.vw_kpi_dotacion_mensual AS
WITH emp AS (
  SELECT e.id_empleado, e.departamento, e.fecha_ingreso, e.fecha_egreso FROM rrhh.vw_kpi_empleado e
),
contrato_dep AS (
  SELECT c.id_empleado, c.fecha_inicio, c.fecha_fin, c.sueldo_base
  FROM rrhh.contrato c
)
SELECT m.mes, m.periodo, d.departamento,
       count(*) FILTER (WHERE emp.fecha_ingreso < m.mes AND (emp.fecha_egreso IS NULL OR emp.fecha_egreso >= m.mes)) AS dotacion_inicio,
       count(*) FILTER (WHERE emp.fecha_ingreso <= m.fin_mes AND (emp.fecha_egreso IS NULL OR emp.fecha_egreso > m.fin_mes)) AS dotacion_fin,
       count(*) FILTER (WHERE emp.fecha_ingreso BETWEEN m.mes AND m.fin_mes) AS ingresos,
       count(*) FILTER (WHERE emp.fecha_egreso BETWEEN m.mes AND m.fin_mes) AS egresos,
       m.dias_habiles,
       m.dias_habiles * count(*) FILTER (WHERE emp.fecha_ingreso <= m.fin_mes AND (emp.fecha_egreso IS NULL OR emp.fecha_egreso > m.fin_mes)) AS dias_habiles_disponibles,
       COALESCE((
         SELECT sum(c.sueldo_base)
         FROM contrato_dep c JOIN emp e2 USING (id_empleado)
         WHERE e2.departamento = d.departamento
           AND c.fecha_inicio <= m.fin_mes
           AND (c.fecha_fin IS NULL OR c.fecha_fin > m.fin_mes)
           AND (e2.fecha_egreso IS NULL OR e2.fecha_egreso > m.fin_mes)
       ), 0)::numeric(14,2) AS costo_nomina,
       m.cerrado
FROM rrhh.vw_kpi_mes m
CROSS JOIN (SELECT DISTINCT departamento FROM emp) d
LEFT JOIN emp ON emp.departamento = d.departamento
GROUP BY m.mes, m.periodo, m.fin_mes, m.dias_habiles, m.cerrado, d.departamento;

-- -----------------------------------------------------------------------------
-- Ausentismo: días hábiles de ausencia por mes, departamento y tipo
-- -----------------------------------------------------------------------------
CREATE VIEW rrhh.vw_kpi_ausentismo_mensual AS
SELECT date_trunc('month', dia)::date AS mes,
       to_char(dia, 'YYYY-MM') AS periodo,
       e.departamento,
       t.nombre AS tipo_ausencia,
       lower(t.nombre) = 'vacaciones' AS es_vacaciones,
       count(*) AS dias_habiles_ausencia,
       count(DISTINCT s.id_empleado) AS personas
FROM rrhh.solicitud_ausencia s
JOIN rrhh.tipo_ausencia t USING (id_tipo_ausencia)
JOIN rrhh.vw_kpi_empleado e USING (id_empleado)
CROSS JOIN LATERAL generate_series(s.fecha_inicio, s.fecha_fin, interval '1 day') dia
WHERE s.estado IN ('aprobada', 'en_curso', 'finalizada')
  AND extract(isodow FROM dia) < 6
GROUP BY 1, 2, 3, 4, 5;

-- -----------------------------------------------------------------------------
-- Solicitudes de ausencia (hecho)
-- -----------------------------------------------------------------------------
CREATE VIEW rrhh.vw_kpi_solicitudes AS
SELECT s.id_solicitud,
       s.id_empleado,
       e.departamento,
       t.nombre AS tipo_ausencia,
       lower(t.nombre) = 'vacaciones' AS es_vacaciones,
       s.estado,
       CASE WHEN s.estado IN ('aprobada', 'en_curso', 'finalizada') THEN 'Aprobada'
            WHEN s.estado = 'rechazada' THEN 'Rechazada'
            WHEN s.estado = 'pendiente' THEN 'Pendiente'
            ELSE 'Cancelada' END AS resultado,
       s.fecha_inicio,
       s.fecha_fin,
       s.dias_solicitados,
       s.fecha_solicitud::date AS fecha_solicitud,
       date_trunc('month', s.fecha_solicitud)::date AS mes_solicitud,
       s.fecha_decision::date AS fecha_decision,
       CASE WHEN s.fecha_decision IS NOT NULL
            THEN round(extract(epoch FROM s.fecha_decision - s.fecha_solicitud) / 86400.0, 2) END AS dias_respuesta
FROM rrhh.solicitud_ausencia s
JOIN rrhh.tipo_ausencia t USING (id_tipo_ausencia)
JOIN rrhh.vw_kpi_empleado e USING (id_empleado);

-- -----------------------------------------------------------------------------
-- Postulantes (embudo)
-- -----------------------------------------------------------------------------
CREATE VIEW rrhh.vw_kpi_postulantes AS
SELECT p.id_postulante,
       p.cargo_postulado,
       COALESCE((SELECT d.nombre FROM rrhh.cargo c JOIN rrhh.departamento d USING (id_departamento)
                 WHERE c.nombre = p.cargo_postulado ORDER BY c.id_cargo LIMIT 1), 'Otro') AS departamento,
       p.estado,
       CASE p.estado WHEN 'Recibido' THEN 1 WHEN 'En revisión' THEN 2 WHEN 'Entrevista' THEN 3
                     WHEN 'Seleccionado' THEN 4 WHEN 'Contratado' THEN 5 ELSE 6 END AS orden_etapa,
       p.fecha_postulacion,
       date_trunc('month', p.fecha_postulacion)::date AS mes_postulacion,
       (SELECT count(*) FROM rrhh.entrevista i WHERE i.id_postulante = p.id_postulante) AS entrevistas
FROM rrhh.postulante p;

-- -----------------------------------------------------------------------------
-- Contratos por vencer (90 días)
-- -----------------------------------------------------------------------------
CREATE VIEW rrhh.vw_kpi_contratos_por_vencer AS
WITH ref AS (SELECT (now() AT TIME ZONE 'America/Santiago')::date AS hoy)
SELECT c.id_contrato, c.id_empleado, e.nombre_completo, e.departamento, e.cargo,
       c.tipo_contrato, c.fecha_fin, c.fecha_fin - ref.hoy AS dias_restantes
FROM rrhh.contrato c
CROSS JOIN ref
JOIN rrhh.vw_kpi_empleado e USING (id_empleado)
WHERE c.estado = 'activo' AND c.fecha_fin BETWEEN ref.hoy AND ref.hoy + 90;

-- -----------------------------------------------------------------------------
-- Valor actual de cada KPI frente a su meta
-- -----------------------------------------------------------------------------
CREATE VIEW rrhh.vw_kpi_valores AS
WITH ref AS (
  SELECT (now() AT TIME ZONE 'America/Santiago')::date AS hoy,
         (date_trunc('month', (now() AT TIME ZONE 'America/Santiago')) - interval '1 month')::date AS mes_cerrado
),
emp AS (SELECT * FROM rrhh.vw_kpi_empleado),
rotacion AS (
  SELECT count(*) FILTER (WHERE fecha_egreso > ref.hoy - 365 AND fecha_egreso <= ref.hoy) AS egresos,
         (count(*) FILTER (WHERE fecha_ingreso <= ref.hoy - 365 AND (fecha_egreso IS NULL OR fecha_egreso > ref.hoy - 365))
          + count(*) FILTER (WHERE fecha_ingreso <= ref.hoy AND (fecha_egreso IS NULL OR fecha_egreso > ref.hoy))) / 2.0 AS dotacion_promedio,
         count(*) FILTER (WHERE fecha_ingreso > ref.hoy - 365 AND fecha_ingreso <= ref.hoy) AS ingresos_12m,
         count(*) FILTER (WHERE fecha_ingreso > ref.hoy - 365 AND fecha_ingreso <= ref.hoy AND estado = 'activo') AS ingresos_12m_activos
  FROM emp, ref
),
ausentismo AS (
  SELECT COALESCE((SELECT sum(a.dias_habiles_ausencia) FROM rrhh.vw_kpi_ausentismo_mensual a
                   WHERE a.mes = ref.mes_cerrado AND NOT a.es_vacaciones), 0) AS dias,
         COALESCE((SELECT sum(d.dias_habiles_disponibles) FROM rrhh.vw_kpi_dotacion_mensual d
                   WHERE d.mes = ref.mes_cerrado), 0) AS disponibles
  FROM ref
),
solicitudes AS (
  SELECT count(*) FILTER (WHERE s.estado = 'pendiente') AS pendientes,
         avg(s.dias_respuesta) FILTER (WHERE s.fecha_decision > ref.hoy - 90) AS respuesta,
         count(*) FILTER (WHERE s.fecha_decision > ref.hoy - 90 AND s.resultado = 'Aprobada') AS aprobadas,
         count(*) FILTER (WHERE s.fecha_decision > ref.hoy - 90 AND s.resultado IN ('Aprobada', 'Rechazada')) AS resueltas
  FROM rrhh.vw_kpi_solicitudes s, ref
),
valores (codigo, valor, detalle) AS (
  SELECT 'DOTACION_ACTIVA', count(*)::numeric, 'Empleados activos' FROM emp WHERE estado = 'activo'
  UNION ALL
  SELECT 'ROTACION_ANUAL', round(100.0 * egresos / NULLIF(dotacion_promedio, 0), 2),
         egresos || ' egresos / dotación promedio ' || round(dotacion_promedio, 1) FROM rotacion
  UNION ALL
  SELECT 'RETENCION_NUEVOS', round(100.0 * ingresos_12m_activos / NULLIF(ingresos_12m, 0), 2),
         ingresos_12m_activos || ' de ' || ingresos_12m || ' ingresos siguen activos' FROM rotacion
  UNION ALL
  SELECT 'COSTO_NOMINA_MENSUAL', COALESCE(sum(sueldo_base), 0), count(*) || ' contratos activos'
  FROM rrhh.contrato WHERE estado = 'activo'
  UNION ALL
  SELECT 'SUELDO_PROMEDIO', round(avg(sueldo_base), 0), count(*) || ' contratos activos'
  FROM rrhh.contrato WHERE estado = 'activo'
  UNION ALL
  SELECT 'ANTIGUEDAD_PROMEDIO', round(avg(antiguedad_anios), 2), 'Sobre la dotación activa'
  FROM emp, ref WHERE estado = 'activo' AND fecha_ingreso <= ref.hoy
  UNION ALL
  SELECT 'EFECTIVIDAD_SELECCION',
         round(100.0 * count(*) FILTER (WHERE estado IN ('Seleccionado', 'Contratado'))
               / NULLIF(count(*) FILTER (WHERE estado IN ('Seleccionado', 'Contratado', 'Rechazado')), 0), 2),
         count(*) FILTER (WHERE estado IN ('Seleccionado', 'Contratado')) || ' seleccionados o contratados de '
           || count(*) FILTER (WHERE estado IN ('Seleccionado', 'Contratado', 'Rechazado')) || ' procesos cerrados'
  FROM rrhh.postulante
  UNION ALL
  SELECT 'AUSENTISMO_MES', round(100.0 * dias / NULLIF(disponibles, 0), 2),
         dias || ' días de ausencia / ' || disponibles || ' días disponibles (' || to_char(ref.mes_cerrado, 'YYYY-MM') || ')'
  FROM ausentismo, ref
  UNION ALL
  SELECT 'SOLICITUDES_PENDIENTES', pendientes, 'Esperan aprobación' FROM solicitudes
  UNION ALL
  SELECT 'TIEMPO_RESPUESTA', round(respuesta, 2), 'Decisiones de los últimos 90 días' FROM solicitudes
  UNION ALL
  SELECT 'TASA_APROBACION', round(100.0 * aprobadas / NULLIF(resueltas, 0), 2),
         aprobadas || ' aprobadas de ' || resueltas || ' resueltas (90 días)' FROM solicitudes
  UNION ALL
  SELECT 'CONTRATOS_POR_VENCER', count(*)::numeric, 'Vencen en los próximos 30 días'
  FROM rrhh.vw_kpi_contratos_por_vencer WHERE dias_restantes <= 30
  UNION ALL
  SELECT 'POSTULANTES_EN_PROCESO', count(*)::numeric, 'Recibidos, en revisión o en entrevista'
  FROM rrhh.postulante WHERE estado IN ('Recibido', 'En revisión', 'Entrevista')
  UNION ALL
  SELECT 'LIQUIDACIONES_PENDIENTES', count(*)::numeric, 'Pendientes de aprobación de RRHH'
  FROM rrhh.liquidacion WHERE estado_aprobacion = 'pendiente'
  UNION ALL
  SELECT 'HORAS_EXTRA_MES', COALESCE(sum(horas), 0), 'Mes ' || to_char(ref.mes_cerrado, 'YYYY-MM')
  FROM rrhh.hora_extra, ref
  WHERE date_trunc('month', fecha_trabajada) = ref.mes_cerrado
  GROUP BY ref.mes_cerrado
)
SELECT k.codigo, k.nombre, k.nivel, k.descripcion, k.formula, k.unidad, k.meta, k.sentido, k.frecuencia, k.fuente, k.orden,
       COALESCE(v.valor, 0) AS valor,
       v.detalle,
       CASE
         WHEN k.sentido = 'informativo' OR k.meta IS NULL THEN NULL
         WHEN k.sentido = 'menor_mejor' THEN COALESCE(v.valor, 0) <= k.meta
         ELSE COALESCE(v.valor, 0) >= k.meta
       END AS cumple_meta,
       (SELECT hoy FROM ref) AS fecha_calculo
FROM rrhh.kpi_definicion k
LEFT JOIN valores v USING (codigo)
ORDER BY k.orden;

COMMIT;
