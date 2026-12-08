CREATE TABLE IF NOT EXISTS rrhh.liquidacion (
  id_liquidacion SERIAL PRIMARY KEY,
  id_empleado INT NOT NULL REFERENCES rrhh.empleado(id_empleado) ON DELETE RESTRICT,
  id_contrato INT NOT NULL REFERENCES rrhh.contrato(id_contrato) ON DELETE RESTRICT,
  -- Primer día del mes remunerado (ej. '2026-11-01' = noviembre 2026).
  periodo DATE NOT NULL CHECK (periodo = date_trunc('month', periodo)::date),
  monto_liquido NUMERIC(10,2) NOT NULL CHECK (monto_liquido >= 0),
  fecha_programada_pago DATE NOT NULL,
  estado_aprobacion VARCHAR(20) NOT NULL DEFAULT 'pendiente'
    CHECK (estado_aprobacion IN ('pendiente', 'aprobada', 'rechazada')),

  -- Respuesta de Finanzas
  id_operacion_financiera VARCHAR(100),
  estado_autorizacion_financiera VARCHAR(30),
  monto_pagado NUMERIC(10,2) CHECK (monto_pagado >= 0),
  fecha_ejecucion_pago DATE,
  id_movimiento_financiero VARCHAR(100),
  motivo_rechazo VARCHAR(255),

  UNIQUE (id_contrato, periodo)
);

CREATE INDEX IF NOT EXISTS idx_liquidacion_empleado ON rrhh.liquidacion (id_empleado);
CREATE INDEX IF NOT EXISTS idx_liquidacion_estado ON rrhh.liquidacion (estado_aprobacion);