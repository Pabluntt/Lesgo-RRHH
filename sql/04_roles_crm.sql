SET search_path TO crm, public;

INSERT INTO rol (nombre, descripcion) VALUES
('CRM_ADMIN', 'Acceso total (CRUD). Capacidad para gestionar configuraciones, auditar acciones, eliminar registros erróneos y reasignar seguimientos entre ejecutivos.'),
('CRM_EJECUTIVO', 'Rol operativo y transaccional. Privilegios limitados a crear nuevas interacciones, actualizar seguimientos y consultar el historial del cliente en los formularios.'),
('CRM_ANALISTA', 'Rol táctico y estratégico. Acceso de solo lectura a los datos, diseñado específicamente para la extracción de métricas, análisis de KPIs y alimentación de los dashboards en Power BI.');
