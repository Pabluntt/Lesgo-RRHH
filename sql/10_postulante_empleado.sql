-- Agrega el estado que marca que un postulante seleccionado ya fue contratado.
-- Seguro de ejecutar más de una vez en bases ya existentes.
ALTER TABLE rrhh.postulante DROP CONSTRAINT IF EXISTS postulante_estado_check;
ALTER TABLE rrhh.postulante ADD CONSTRAINT postulante_estado_check
  CHECK (estado IN ('Recibido', 'En revisión', 'Entrevista', 'Seleccionado', 'Contratado', 'Rechazado'));
