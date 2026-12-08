# API de integración entre módulos

Estas rutas permiten que los backends de los módulos consulten el directorio de personas de RRHH y validen responsables antes de asignar una tarea. La autorización se comprueba en el backend de RRHH, usando el módulo solicitante y el rol requerido.

## Base URL

- Desarrollo local de RRHH: `http://localhost:3000`
- RRHH en Docker, llamada desde el host: `http://localhost:3002`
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
