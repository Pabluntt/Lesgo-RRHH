export const MODULE_ROLE_MAP: Record<string, string[]> = {
  compras: ['JEFE_COMPRAS', 'ANALISTA_COMPRAS', 'ASISTENTE_COMPRAS'],
  inventario: ['JEFE_BODEGA', 'OPERADOR_BODEGA', 'CONSULTA_BODEGA'],
  ventas: ['JEFE_VENTAS', 'ANALISTA_VENTAS', 'ASISTENTE_VENTAS'],
  crm: ['CRM_ADMIN', 'CRM_EJECUTIVO', 'CRM_ANALISTA'],
  rrhh: ['Jefe RRHH', 'Jefe(a) RRHH', 'Jefe(a) de RRHH', 'Analista RRHH', 'Analista de RRHH', 'Asistente RRHH', 'Coordinador', 'Analista', 'Asistente', 'Supervisor'],
  logistica: ['LOG_COORDINADOR', 'LOG_DESPACHO', 'LOG_RECEPCION'],
  finanzas: ['JEFE_FINANZAS', 'ANALISTA_FINANZAS', 'ASISTENTE_FINANZAS', 'Contador'],
  postventa: ['JEFE_POSTVENTA', 'ANALISTA_POSTVENTA', 'ASISTENTE_POSTVENTA'],
}
