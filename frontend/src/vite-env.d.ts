/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string
  readonly VITE_MODULE_COMPRAS_URL?: string
  readonly VITE_MODULE_INVENTARIO_URL?: string
  readonly VITE_MODULE_VENTAS_URL?: string
  readonly VITE_MODULE_CRM_URL?: string
  readonly VITE_MODULE_LOGISTICA_URL?: string
  readonly VITE_MODULE_FINANZAS_URL?: string
  readonly VITE_MODULE_POSTVENTA_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
