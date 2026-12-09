-- Eventos de resultado financiero ya procesados. Solo registra qué avisos de Finanzas llegaron:
-- los datos del pago se guardan en rrhh.liquidacion. Un id_evento repetido se ignora (idempotencia).

CREATE TABLE IF NOT EXISTS rrhh.liquidacion_evento_financiero (
  id_evento VARCHAR(100) PRIMARY KEY,
  id_liquidacion INT NOT NULL REFERENCES rrhh.liquidacion(id_liquidacion) ON DELETE RESTRICT,
  recibido_en TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Estados definidos por Finanzas para la autorización del pago.
ALTER TABLE rrhh.liquidacion DROP CONSTRAINT IF EXISTS liquidacion_estado_autorizacion_financiera_check;
ALTER TABLE rrhh.liquidacion
  ADD CONSTRAINT liquidacion_estado_autorizacion_financiera_check
  CHECK (estado_autorizacion_financiera IN ('pendiente', 'autorizada', 'rechazada'));
