-- Roles de los módulos en el catálogo único rrhh.rol.
-- Reejecutable: actualiza la descripción si el rol ya existe.

INSERT INTO rrhh.rol (nombre, descripcion) VALUES
  ('JEFE_BODEGA', 'Responsable del inventario. Acceso total al módulo: gestiona el maestro de productos y las bodegas, registra ingresos y ajustes de stock (conteo físico, merma o error), define el stock mínimo por bodega y consulta historial, KPIs y alertas.'),
  ('OPERADOR_BODEGA', 'Trabajador de bodega. Registra ingresos de stock y recibe devoluciones; consulta productos, stock por bodega e historial de movimientos. No crea ni edita productos o bodegas, ni registra ajustes.'),
  ('CONSULTA_BODEGA', 'Solo lectura para Marketing u otras áreas: consulta el catálogo, el stock por bodega y los reportes en unidades. No registra movimientos ni ve el historial.'),
  ('LOG_COORDINADOR', 'Acceso completo al módulo: emisión, tracking y recepción. Puede anular guías, gestionar tarifas, ver costos de envío y reintentar el descuento de stock.'),
  ('LOG_DESPACHO', 'Prepara las OT de picking de pedidos de Ventas, cubica los bultos, emite guías de despacho y registra el seguimiento en la consola de tracking.'),
  ('LOG_RECEPCION', 'Recibe en muelle las órdenes de compra de Compras y registra las unidades recibidas, dañadas y faltantes.'),
  ('JEFE_COMPRAS', '-'),
  ('ANALISTA_COMPRAS', '-'),
  ('ASISTENTE_COMPRAS', '-'),
  ('JEFE_VENTAS', '-'),
  ('ANALISTA_VENTAS', '-'),
  ('ASISTENTE_VENTAS', '-'),
  ('JEFE_FINANZAS', '-'),
  ('ANALISTA_FINANZAS', '-'),
  ('ASISTENTE_FINANZAS', '-'),
  ('JEFE_POSTVENTA', '-'),
  ('ANALISTA_POSTVENTA', '-'),
  ('ASISTENTE_POSTVENTA', '-')
ON CONFLICT (nombre) DO UPDATE
SET descripcion = EXCLUDED.descripcion;
