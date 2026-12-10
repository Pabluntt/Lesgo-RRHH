-- =============================================================================
-- 11b. Revierte la carga masiva de sql/11_carga_masiva_empleados.sql
-- =============================================================================
-- Borra solo los registros marcados con el dominio @carga.lesgo.cl y sus dependientes.
-- Falla (y no borra nada) si algún empleado cargado ya tiene usuario, roles,
-- liquidaciones u horas extra creados después, para no perder datos reales.
-- =============================================================================

BEGIN;

DO $$
DECLARE
  bloqueos INT;
BEGIN
  CREATE TEMP TABLE carga_emp_ids ON COMMIT DROP AS
  SELECT id_empleado FROM rrhh.empleado WHERE email LIKE '%@carga.lesgo.cl';

  SELECT (SELECT count(*) FROM rrhh.usuario WHERE id_empleado IN (SELECT id_empleado FROM carga_emp_ids))
       + (SELECT count(*) FROM rrhh.empleado_rol WHERE id_empleado IN (SELECT id_empleado FROM carga_emp_ids))
       + (SELECT count(*) FROM rrhh.liquidacion WHERE id_empleado IN (SELECT id_empleado FROM carga_emp_ids))
       + (SELECT count(*) FROM rrhh.hora_extra WHERE id_empleado IN (SELECT id_empleado FROM carga_emp_ids))
       + (SELECT count(*) FROM rrhh.entrevista WHERE id_entrevistador IN (SELECT id_empleado FROM carga_emp_ids))
  INTO bloqueos;
  IF bloqueos > 0 THEN
    RAISE EXCEPTION 'Hay % registros reales que dependen de empleados de la carga; revísalos antes de revertir.', bloqueos;
  END IF;

  DELETE FROM rrhh.documento
  WHERE id_solicitud IN (SELECT id_solicitud FROM rrhh.solicitud_ausencia WHERE id_empleado IN (SELECT id_empleado FROM carga_emp_ids));
  DELETE FROM rrhh.solicitud_ausencia WHERE id_empleado IN (SELECT id_empleado FROM carga_emp_ids);
  DELETE FROM rrhh.desvinculacion WHERE id_empleado IN (SELECT id_empleado FROM carga_emp_ids);
  DELETE FROM rrhh.contrato_cargo
  WHERE id_contrato IN (SELECT id_contrato FROM rrhh.contrato WHERE id_empleado IN (SELECT id_empleado FROM carga_emp_ids));
  DELETE FROM rrhh.contrato WHERE id_empleado IN (SELECT id_empleado FROM carga_emp_ids);
  DELETE FROM rrhh.empleado WHERE id_empleado IN (SELECT id_empleado FROM carga_emp_ids);
  DELETE FROM rrhh.entrevista WHERE id_postulante IN (SELECT id_postulante FROM rrhh.postulante WHERE email LIKE '%@carga.lesgo.cl');
  DELETE FROM rrhh.postulante WHERE email LIKE '%@carga.lesgo.cl';

  INSERT INTO rrhh.auditoria (id_empleado_actor, accion, entidad, id_registro, valor_nuevo)
  VALUES (1, 'DELETE', 'carga_masiva', '11b_revertir_carga_masiva.sql',
          jsonb_build_object('marca', '@carga.lesgo.cl', 'motivo', 'Reversión de la carga masiva'));
END $$;

COMMIT;
