CREATE TABLE IF NOT EXISTS rrhh.desvinculacion (
  id_desvinculacion SERIAL PRIMARY KEY,
  id_empleado INT NOT NULL REFERENCES rrhh.empleado(id_empleado) ON DELETE RESTRICT,
  id_contrato INT REFERENCES rrhh.contrato(id_contrato) ON DELETE RESTRICT,
  motivo VARCHAR(120) NOT NULL,
  fecha_efectiva DATE NOT NULL,
  estado VARCHAR(20) NOT NULL DEFAULT 'Pendiente'
    CHECK (estado IN ('Pendiente', 'En proceso', 'Finalizado', 'Cancelado')),
  observaciones VARCHAR(1000),
  creado_por INT REFERENCES rrhh.empleado(id_empleado) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_desvinculacion_empleado_fecha
  ON rrhh.desvinculacion (id_empleado, fecha_efectiva DESC);

INSERT INTO rrhh.tipo_ausencia (nombre, descripcion, requiere_documento) VALUES
  ('Vacaciones', 'Descanso anual legal', FALSE),
  ('Licencia Médica', 'Ausencia por enfermedad o accidente', TRUE),
  ('Permiso Administrativo', 'Permiso administrativo', FALSE),
  ('Permiso por Fallecimiento', 'Permiso por duelo familiar', TRUE),
  ('Permiso por Matrimonio', 'Permiso por matrimonio', FALSE),
  ('Licencia Maternal/Paternal', 'Permiso por nacimiento', TRUE),
  ('Permiso Gremial', 'Ausencia por representación sindical', FALSE),
  ('Ausencia por Cita Médica', 'Cita médica acreditada', TRUE),
  ('Permiso por Traslado', 'Permiso por cambio de residencia', FALSE),
  ('Licencia por Accidente Laboral', 'Accidente de trabajo', TRUE)
ON CONFLICT (nombre) DO NOTHING;
