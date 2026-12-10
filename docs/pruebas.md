# Pruebas manuales de RRHH

Guía para revisar los cambios recientes de acceso básico, vacaciones, ciclo diario de estados, activación de empleados/cuentas y elegibilidad de responsables para otros módulos.

## Preparación

Usa una base de desarrollo o datos de prueba. No prepares ni cambies contratos, estados o solicitudes en producción.

1. Inicia el stack central desde la raíz del ERP:

   ```bash
   docker compose up -d --build rrhh-backend rrhh-web
   ```

2. Abre <http://localhost:8081> e inicia sesión con una cuenta activa de RRHH.
3. Para probar administración, usa una cuenta con `Administrador` o `Jefe RRHH`. Para probar acceso básico, usa una cuenta activa sin filas en `rrhh.empleado_rol`.
4. Mira el resultado de las reconciliaciones con:

   ```bash
   docker compose logs -f rrhh-backend
   ```

El chequeo persistente corre al iniciar el backend y vuelve a ejecutarse cada 24 horas. Usa la fecha de `America/Santiago`. Si modifica registros, deja un mensaje `Chequeo diario RRHH` y auditoría con actor de sistema (`id_empleado_actor IS NULL`).

## 1. Empleado sin roles: acceso personal a RRHH

**Preparación:** cuenta de empleado activa, perfil completo y sin roles asignados.

1. Inicia sesión y abre el selector de módulos.
2. Comprueba que RRHH esté habilitado y que el resto de módulos siga bloqueado si no tiene roles para ellos.
3. En RRHH, abre **Mis vacaciones** y crea una solicitud propia; luego abre **Mis licencias** y crea una solicitud de ausencia propia.
4. Comprueba que la cuenta solo vea sus propios datos y solicitudes. No debe ver las opciones de administración de empleados, postulantes, contratos, liquidaciones ni usuarios.

Si el perfil está incompleto, completa primero los datos requeridos; no se permite enviar solicitudes con el perfil incompleto.

## 2. Regreso al selector con Atrás

1. Desde el selector, abre **Recursos Humanos**.
2. Pulsa Atrás en el navegador.
3. Debe aparecer de nuevo el selector de los ocho módulos, conservando la sesión.
4. Pulsa Adelante; RRHH debe volver a cargar.

## 3. Rechazo de vacaciones o ausencia

**Preparación:** cuenta con permisos de RRHH y una solicitud en estado `Pendiente` que no pertenezca al aprobador si este no es jefe.

1. Abre la bandeja **Vacaciones** o **Licencias**.
2. Rechaza la solicitud.
3. Debe guardarse con estado `Rechazada`, aparecer el cambio en la auditoría y no producir un error HTTP 500.
4. Comprueba que una solicitud ya resuelta no pueda volver a decidirse.

## 4. Reconciliación diaria de contratos, empleados, usuarios y vacaciones

Prepara estos casos en datos descartables y reinicia `rrhh-backend`; el chequeo se ejecuta al arrancar. Como alternativa, espera al siguiente intervalo de 24 horas.

| Dato preparado | Resultado esperado |
| --- | --- |
| Contrato `activo`, no indefinido, `fecha_fin` anterior a hoy en Santiago | Contrato pasa a `finalizado`. |
| Contrato indefinido o con fecha de término hoy/futura | No cambia de estado. |
| Empleado `activo` cuyo contrato más reciente está `finalizado` | Empleado pasa a `inactivo`. |
| Empleado ya `inactivo` | Se mantiene `inactivo`. |
| Vacación `aprobada` que comienza hoy o está en curso | Solicitud pasa a `en_curso`. |
| Vacación `aprobada` o `en_curso` cuya fecha final ya pasó | Solicitud pasa a `finalizada`. |
| Cuenta `activo` de empleado inactivo o con vacaciones en curso hoy | Cuenta pasa a `inactivo`; no se reactiva automáticamente después. |
| Cuenta ya `inactivo` o `bloqueado` | El chequeo no la activa ni desbloquea. |

Verifica los estados en `rrhh.contrato`, `rrhh.empleado`, `rrhh.usuario` y `rrhh.solicitud_ausencia`. Las vacaciones se evalúan por tipo `Vacaciones`; las otras ausencias no desactivan cuentas.

## 5. Activación manual desde «Usuarios y roles»

La tabla muestra por separado **Estado empleado** y **Estado cuenta**.

### Empleado sin contrato vigente

1. Selecciona un empleado inactivo cuyo contrato más reciente esté finalizado, vencido o aún no haya comenzado.
2. Cambia **Estado empleado** a `Activo` y guarda.
3. Debe rechazarse el cambio con `Este empleado no cuenta con un contrato vigente.` El estado permanece inactivo.

### Empleado con contrato vigente

1. Selecciona un empleado inactivo cuyo contrato más reciente esté activo, ya haya comenzado y no haya vencido.
2. Cambia **Estado empleado** a `Activo` y guarda.
3. Debe quedar activo. Si la cuenta estaba inactiva, permanece inactiva hasta que se active por separado.

### Activación de cuenta

1. Intenta activar la cuenta de un empleado sin contrato vigente. Debe aparecer el mismo error de contrato vigente.
2. Intenta activar la cuenta de un empleado inactivo con contrato vigente. Debe aparecer `No se puede activar el usuario: el empleado está inactivo.`
3. Intenta activar la cuenta de un empleado con una vacación `aprobada` o `en_curso` que incluya hoy. Debe aparecer `No se puede activar el usuario: el empleado tiene vacaciones activas.`
4. Con empleado activo, contrato vigente y sin vacaciones actuales, activa la cuenta. Debe guardarse y permitir iniciar sesión.

Al cambiar un empleado a inactivo, una cuenta suya que esté activa se inactiva en la misma transacción. Los estados persistidos solo se modifican si toda la operación pasa las validaciones.

## 6. Validación central de elegibilidad para asignaciones de otros módulos

RRHH ofrece endpoints backend a backend documentados en [`APIS_MODULOS.md`](APIS_MODULOS.md). Para validar una asignación individual, el módulo debe consultar:

```text
GET /hr/modules/{moduleId}/employees/{employeeId}/eligibility?requiredRole={role}
```

La consulta debe incluir `X-Caller-Module` y `X-Module-API-Key`. La clave se guarda solo en el backend del módulo, nunca en el frontend. Por ejemplo, para comprobar si el empleado 42 puede asumir `LOG_DESPACHO` en Logística:

```bash
curl -i \
  -H 'X-Caller-Module: logistica' \
  -H "X-Module-API-Key: $CLAVE_LOGISTICA" \
  'http://localhost:8081/api/hr/modules/logistica/employees/42/eligibility?requiredRole=LOG_DESPACHO'
```

En el entorno central, `http://localhost:8081/api` pasa por el proxy de RRHH. Si se llama directamente al backend desde otro contenedor, se usa la URL interna configurada para RRHH y la ruta `/hr/modules/...` sin el prefijo del proxy.

### Persona asignable

1. Elige un empleado con estado `activo`, cuenta de usuario `activo` y el rol requerido asignado para el módulo.
2. Consulta su elegibilidad con el endpoint anterior.
3. Debe responder `200` con `allowed: true` y `reason: "ELIGIBLE"`.

### Casos no asignables

Repite la consulta cambiando un solo requisito cada vez. Debe responder `200` con `allowed: false` y el motivo correspondiente:

| Preparación | Motivo esperado |
| --- | --- |
| ID de empleado inexistente | `EMPLOYEE_NOT_FOUND` |
| Empleado inactivo | `EMPLOYEE_INACTIVE` |
| Empleado sin cuenta en `rrhh.usuario` | `NO_USER_ACCOUNT` |
| Cuenta inactiva o bloqueada | `USER_INACTIVE` |
| Empleado activo y con cuenta activa, pero sin el rol solicitado | `ROLE_NOT_ASSIGNED` |

Comprueba también que un módulo no pueda consultar otro módulo cambiando `moduleId` o usando una clave distinta: RRHH debe rechazar la solicitud por autorización. Un módulo debe consultar este endpoint al guardar la asignación, además de usar `/users` para llenar el selector; una lista cargada antes puede quedar desactualizada.

## Consulta rápida de datos

Estas consultas son de solo lectura para confirmar los resultados; ejecútalas con acceso autorizado a la base de desarrollo:

```sql
SELECT id_empleado, estado
FROM rrhh.empleado
ORDER BY id_empleado;

SELECT id_contrato, id_empleado, tipo_contrato, fecha_inicio, fecha_fin, estado
FROM rrhh.contrato
ORDER BY id_empleado, fecha_inicio DESC, id_contrato DESC;

SELECT id_empleado, estado
FROM rrhh.usuario
ORDER BY id_empleado;

SELECT s.id_solicitud, s.id_empleado, t.nombre AS tipo, s.fecha_inicio, s.fecha_fin, s.estado
FROM rrhh.solicitud_ausencia s
JOIN rrhh.tipo_ausencia t USING (id_tipo_ausencia)
ORDER BY s.id_solicitud DESC;

SELECT id_empleado_actor, accion, entidad, id_registro, valor_nuevo, fecha_hora
FROM rrhh.auditoria
ORDER BY fecha_hora DESC
LIMIT 30;
```
