# API de integración entre módulos

Estas rutas permiten que los backends de los módulos consulten el directorio de personas de RRHH, validen responsables antes de asignar una tarea y registren en la auditoría los cambios que realizan. La autorización se comprueba en el backend de RRHH, usando una clave privada del módulo solicitante.

## Base URL

- Desarrollo local de RRHH: `http://localhost:3000`
- RRHH en Docker, llamada desde el host: `http://localhost:3002`
- RRHH en el Compose central, desde otro contenedor de la red `erp`: `http://rrhh-backend:3000`
- RRHH en Docker, llamada desde otro contenedor: `http://host.docker.internal:3002` (el contenedor cliente debe tener configurado el host gateway).
- RRHH en Docker, a través del proxy del frontend: `http://localhost:8081/api`

Con el proxy de Docker, el prefijo `/api` se elimina antes de que la ruta llegue al backend. Los dos ejemplos de rutas siguientes se muestran sin prefijo; por ejemplo, el primer endpoint por el proxy queda `http://localhost:8081/api/hr/modules/logistica/users`.

## Autenticación de servicio

Estas rutas son para llamadas **backend a backend**. No se debe incluir la clave en React, en variables `VITE_*`, ni en el navegador.

Cada módulo usa una clave privada distinta y solo puede consultar los datos de su propio módulo. En `backend/.env` de RRHH se configura un objeto JSON con las claves de cada módulo habilitado:

```env
MODULE_API_KEYS='{"logistica":"<CLAVE_PRIVADA_DE_LOGISTICA>","compras":"<CLAVE_PRIVADA_DE_COMPRAS>"}'
```

Genera una clave aleatoria por módulo, por ejemplo con `openssl rand -hex 32`. Configura cada valor en el backend del módulo correspondiente y en RRHH. No reutilices la clave de JWT ni subas estos secretos a Git. Si se ejecuta RRHH con Docker Compose, `backend/.env` se carga en el contenedor.

Cada solicitud debe incluir estos encabezados:

```http
X-Caller-Module: logistica
X-Module-API-Key: <CLAVE_PRIVADA_DE_LOGISTICA>
```

`X-Caller-Module` debe ser uno de `compras`, `inventario`, `ventas`, `crm`, `rrhh`, `logistica`, `finanzas` o `postventa`. La ruta debe apuntar al mismo módulo que declara el encabezado; una credencial de Logística no puede consultar el directorio de Compras. Si falta la configuración, RRHH responde `503` y no habilita estas rutas.

## 1. Consultar personas elegibles para un módulo

### `GET /hr/modules/{moduleId}/users`

Devuelve empleados con cuenta activa y empleado activo que tengan al menos un rol válido para el módulo solicitante. La respuesta contiene solo identificador, nombre y roles del módulo.

**Parámetros de ruta**

| Parámetro | Requerido | Descripción |
|---|---:|---|
| `moduleId` | Sí | Módulo que llama a RRHH; debe coincidir con `X-Caller-Module`. |

**Parámetros de consulta**

| Parámetro | Requerido | Descripción |
|---|---:|---|
| `role` | No | Filtra por un rol permitido del módulo. Si se omite, devuelve personas con cualquiera de los roles del módulo. |

Roles por módulo:

- `logistica`: `LOG_COORDINADOR`, `LOG_DESPACHO`, `LOG_RECEPCION`
- `inventario`: `JEFE_BODEGA`, `OPERADOR_BODEGA`, `CONSULTA_BODEGA`
- `compras`: `JEFE_COMPRAS`, `ANALISTA_COMPRAS`, `ASISTENTE_COMPRAS`
- `ventas`: `JEFE_VENTAS`, `ANALISTA_VENTAS`, `ASISTENTE_VENTAS`
- `crm`: `CRM_ADMIN`, `CRM_EJECUTIVO`, `CRM_ANALISTA`
- `finanzas`: `JEFE_FINANZAS`, `ANALISTA_FINANZAS`, `ASISTENTE_FINANZAS`
- `postventa`: `JEFE_POSTVENTA`, `ANALISTA_POSTVENTA`, `ASISTENTE_POSTVENTA`

Los roles RRHH vigentes están definidos en el catálogo `rrhh.rol`; se consultan dentro de `MODULE_ROLE_MAP` en el backend.

**Ejemplo de solicitud**

```http
GET /hr/modules/logistica/users?role=LOG_DESPACHO
X-Caller-Module: logistica
X-Module-API-Key: <CLAVE_PRIVADA_DE_LOGISTICA>
```

**Respuesta `200 OK`**

```json
[
  {
    "employeeId": 42,
    "name": "Camila Torres",
    "roles": ["LOG_DESPACHO"]
  }
]
```

Si no hay personas que cumplan el filtro, responde `200 OK` con `[]`. No incluye correo, RUT, contraseña ni estado de acceso.

## 2. Validar si una persona puede asumir un rol

### `GET /hr/modules/{moduleId}/employees/{employeeId}/eligibility?requiredRole={role}`

Comprueba que el rol exista dentro del módulo indicado y que el empleado esté activo, tenga una cuenta activa y posea el rol. Sirve para validar una asignación individual antes de guardarla.

**Parámetros de ruta**

| Parámetro | Requerido | Descripción |
|---|---:|---|
| `moduleId` | Sí | Módulo que realiza la consulta y para el que se valida la asignación. |
| `employeeId` | Sí | ID de `rrhh.empleado`. Debe ser un entero positivo. |

**Parámetros de consulta**

| Parámetro | Requerido | Descripción |
|---|---:|---|
| `requiredRole` | Sí | Rol exacto requerido por la tarea. Debe pertenecer a `moduleId`. |

**Ejemplo de solicitud**

```http
GET /hr/modules/logistica/employees/42/eligibility?requiredRole=LOG_DESPACHO
X-Caller-Module: logistica
X-Module-API-Key: <CLAVE_PRIVADA_DE_LOGISTICA>
```

**Respuesta `200 OK`, asignable**

```json
{
  "moduleId": "logistica",
  "employeeId": 42,
  "requiredRole": "LOG_DESPACHO",
  "allowed": true,
  "reason": "ELIGIBLE"
}
```

**Respuesta `200 OK`, no asignable**

```json
{
  "moduleId": "logistica",
  "employeeId": 42,
  "requiredRole": "LOG_DESPACHO",
  "allowed": false,
  "reason": "ROLE_NOT_ASSIGNED"
}
```

Los valores posibles de `reason` cuando `allowed` es `false` son:

- `EMPLOYEE_NOT_FOUND`: el ID no existe.
- `EMPLOYEE_INACTIVE`: el registro del empleado está inactivo.
- `NO_USER_ACCOUNT`: el empleado no tiene cuenta del ERP.
- `USER_INACTIVE`: la cuenta está inactiva o bloqueada.
- `ROLE_NOT_ASSIGNED`: no tiene el rol solicitado.

El endpoint responde `400 Bad Request` si el módulo o rol no es válido, o si faltan parámetros obligatorios.

## Errores comunes

| HTTP | Significado |
|---:|---|
| `400` | Módulo/rol inválido, parámetro obligatorio ausente o ID inválido. |
| `401` | Faltan encabezados, el módulo llamador no existe o la clave no coincide. |
| `403` | No corresponde consultar el directorio de otro módulo. |
| `503` | `MODULE_API_KEYS` falta, tiene JSON inválido, no contiene una clave para el módulo o la clave configurada es menor a 64 caracteres. |

## Recomendación de uso

1. Consulta `/users` para mostrar opciones al asignar responsables.
2. Antes de guardar una asignación, consulta `/eligibility` con el ID y rol elegido.
3. Vuelve a validar al guardar; la disponibilidad puede cambiar después de cargar la lista.
4. Conserva la clave solo en el servidor del módulo. No la expongas al cliente web.

La comprobación central confirma identidad, estado y rol en el momento de la consulta. El módulo que guarda la tarea debe volver a consultar la elegibilidad al persistir la asignación.

## 3. Registrar cambios en la auditoría de RRHH

### `POST /hr/modules/{moduleId}/audit`

Permite a un backend de módulo registrar en `rrhh.auditoria` una acción ya realizada. La ruta está protegida con la misma clave privada por módulo de las consultas anteriores. El módulo de la ruta debe coincidir con `X-Caller-Module`.

**Cuerpo JSON**

| Campo | Requerido | Descripción |
|---|---:|---|
| `employeeId` | Sí | ID del empleado que realizó la acción. Debe ser un entero positivo existente en `rrhh.empleado`. El backend llamador debe obtenerlo desde el JWT validado de RRHH, no confiar en un ID enviado por el navegador. |
| `action` | Sí | Acción realizada, hasta 50 caracteres; por ejemplo `CREATE`, `UPDATE` o `DELETE`. |
| `entity` | Sí | Entidad del módulo, hasta 80 caracteres; por ejemplo `pedido`. RRHH guarda automáticamente `ventas:pedido` para una llamada desde Ventas. |
| `recordId` | Sí | Identificador del registro afectado, como texto no vacío o entero seguro, hasta 100 caracteres. |
| `previousValue` | Condicional | Valor JSON anterior. Se requiere este campo o `newValue`; admite hasta 16 KB. |
| `newValue` | Condicional | Valor JSON nuevo. Se requiere este campo o `previousValue`; admite hasta 16 KB. Para crear, envía `previousValue: null`; para eliminar, `newValue: null`. |
| `ipAddress` | No | IP del usuario final, IPv4 o IPv6. Envíala solo si el backend del módulo la obtuvo de una fuente confiable; la IP de la conexión entre contenedores identifica al servicio, no al usuario. |

**Ejemplo de solicitud**

```http
POST /hr/modules/ventas/audit
X-Caller-Module: ventas
X-Module-API-Key: <CLAVE_PRIVADA_DE_VENTAS>
Content-Type: application/json
```

```json
{
  "employeeId": 42,
  "action": "UPDATE",
  "entity": "pedido",
  "recordId": "987",
  "previousValue": { "estado": "Pendiente" },
  "newValue": { "estado": "Preparando" },
  "ipAddress": "203.0.113.42"
}
```

En el Compose central, la URL interna es `http://rrhh-backend:3000/hr/modules/ventas/audit`. La clave se configura en `MODULE_API_KEYS` dentro de RRHH y en una variable privada del backend llamador. Nunca debe enviarse desde el frontend.

**Respuesta `201 Created`**

```json
{
  "id": 314,
  "createdAt": "2026-12-10T14:30:00.000Z",
  "moduleId": "ventas",
  "employeeId": 42,
  "action": "UPDATE",
  "entity": "ventas:pedido",
  "recordId": "987",
  "ipAddress": "203.0.113.42"
}
```

El evento se escribe después de completar la operación del módulo llamador. No incluye claves, contraseñas, datos de pago ni otros secretos en `previousValue` o `newValue`.

Responde `400` si el contenido no cumple el contrato o el empleado no existe; `401` si faltan o no coinciden las credenciales; `403` si la clave pertenece a otro módulo; y `503` si RRHH no tiene una clave configurada para ese módulo.
