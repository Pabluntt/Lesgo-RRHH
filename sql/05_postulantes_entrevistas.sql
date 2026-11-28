CREATE SCHEMA IF NOT EXISTS rrhh;

CREATE TABLE IF NOT EXISTS rrhh.postulante (
  id_postulante SERIAL PRIMARY KEY,
  nombre VARCHAR(100) NOT NULL,
  apellido VARCHAR(100) NOT NULL,
  email VARCHAR(150) NOT NULL,
  telefono VARCHAR(30),
  cargo_postulado VARCHAR(120) NOT NULL,
  fecha_postulacion DATE NOT NULL DEFAULT CURRENT_DATE,
  estado VARCHAR(30) NOT NULL DEFAULT 'Recibido'
    CHECK (estado IN ('Recibido', 'En revisión', 'Entrevista', 'Seleccionado', 'Rechazado')),
  observaciones TEXT,
  creado_en TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE (email, cargo_postulado)
);

CREATE INDEX IF NOT EXISTS idx_postulante_estado ON rrhh.postulante (estado);
CREATE INDEX IF NOT EXISTS idx_postulante_cargo ON rrhh.postulante (cargo_postulado);

CREATE TABLE IF NOT EXISTS rrhh.entrevista (
  id_entrevista SERIAL PRIMARY KEY,
  id_postulante INT NOT NULL REFERENCES rrhh.postulante(id_postulante) ON DELETE CASCADE,
  fecha_hora TIMESTAMPTZ NOT NULL,
  tipo VARCHAR(30) NOT NULL DEFAULT 'Inicial'
    CHECK (tipo IN ('Inicial', 'Técnica', 'Final')),
  id_entrevistador INT NOT NULL REFERENCES rrhh.empleado(id_empleado) ON DELETE RESTRICT,
  entrevistador_legacy VARCHAR(150),
  modalidad VARCHAR(20) NOT NULL DEFAULT 'Remota'
    CHECK (modalidad IN ('Remota', 'Presencial')),
  observaciones TEXT,
  estado VARCHAR(20) NOT NULL DEFAULT 'Programada'
    CHECK (estado IN ('Programada', 'Realizada', 'Cancelada')),
  creado_en TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Compatibilidad con la versión anterior, que guardaba el nombre como texto.
ALTER TABLE rrhh.entrevista
  ADD COLUMN IF NOT EXISTS id_entrevistador INT REFERENCES rrhh.empleado(id_empleado) ON DELETE RESTRICT;
ALTER TABLE rrhh.entrevista
  ADD COLUMN IF NOT EXISTS entrevistador_legacy VARCHAR(150);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'rrhh' AND table_name = 'entrevista' AND column_name = 'entrevistador'
  ) THEN
    EXECUTE 'UPDATE rrhh.entrevista SET entrevistador_legacy = entrevistador WHERE entrevistador_legacy IS NULL';
    EXECUTE 'ALTER TABLE rrhh.entrevista ALTER COLUMN entrevistador DROP NOT NULL';
  END IF;

  EXECUTE $sql$
    UPDATE rrhh.entrevista i
    SET id_entrevistador = e.id_empleado
    FROM rrhh.empleado e
    WHERE i.id_entrevistador IS NULL
      AND lower(trim(i.entrevistador_legacy)) = lower(trim(concat(e.nombre, ' ', e.apellido)))
  $sql$;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'entrevista_entrevistador_requerido'
  ) THEN
    ALTER TABLE rrhh.entrevista
      ADD CONSTRAINT entrevista_entrevistador_requerido
      CHECK (id_entrevistador IS NOT NULL) NOT VALID;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_entrevista_postulante_fecha
  ON rrhh.entrevista (id_postulante, fecha_hora);
