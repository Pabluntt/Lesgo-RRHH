# Lesgo RRHH

Base de una plataforma de recursos humanos con frontend en React y backend en NestJS. El proyecto está organizado como un monorepo de npm y puede ejecutarse localmente o con Docker Compose.

## Tecnologías

- **Frontend:** React, TypeScript, Vite, Tailwind CSS y CSS.
- **Backend:** NestJS y TypeScript.
- **Contenedores:** Docker y Docker Compose.
- **Autenticación demo:** bcryptjs y JWT.

## Requisitos

Para desarrollo local:

- Node.js 22 o posterior.
- npm.

Para ejecutar con contenedores:

- Docker Engine o Docker Desktop con Docker Compose.

## Desarrollo local

Instala las dependencias desde la raíz:

```bash
npm install
```

Inicia frontend y backend en paralelo:

```bash
npm run dev
```

Direcciones locales:

- Frontend (Vite): <http://localhost:5173>
- Backend (NestJS): <http://localhost:3000>
- Endpoint de estado: <http://localhost:3000/>

Después de iniciar sesión, el selector muestra los ocho módulos y habilita los que corresponden al rol de la cuenta. Los otros siete módulos se redirigen a sus respectivas URLs, configurables en el frontend con `VITE_MODULE_COMPRAS_URL`, `VITE_MODULE_INVENTARIO_URL`, `VITE_MODULE_VENTAS_URL`, `VITE_MODULE_CRM_URL`, `VITE_MODULE_LOGISTICA_URL`, `VITE_MODULE_FINANZAS_URL` y `VITE_MODULE_POSTVENTA_URL`. En desarrollo tienen como valor inicial los puertos `5174` a `5177`, `5173` para Logística y `5179` a `5180` para los dos restantes. Para Docker, define estas variables como argumentos de build del frontend. El selector bloquea visualmente los módulos no permitidos y, antes de redirigir, solicita al backend de RRHH validar el rol mediante una ruta protegida por JWT. Esta comprobación controla el acceso inicial desde Lesgo; para proteger las operaciones internas, cada módulo debe validar permisos en sus propios endpoints.

El frontend del ERP de Logística se abre en <http://localhost:5173>. Desde el directorio `ERP-Logistica`, ejecuta `npm run dev` para levantar frontend y backend; el `docker compose` actual de ese repositorio publica solo el backend en el puerto `3001`.

También puedes iniciar cada aplicación por separado:

```bash
npm run dev:frontend
npm run dev:backend
```

### Acceso de demostración

- Usuario: `admin`
- Contraseña: `admin123`

El login compara la contraseña con un hash bcrypt y entrega un JWT. El usuario de prueba representa la entidad **usuario del ERP**, enlazada al empleado de RRHH con ID `1`. Es una identidad simulada en memoria; no se crea una tabla de usuario duplicada en este módulo.

## Docker Compose

Construye las imágenes e inicia los contenedores:

```bash
docker compose up --build
```

Direcciones con Docker:

- Frontend (Nginx): <http://localhost:8081>
- Backend (NestJS): <http://localhost:3002>
- Endpoint de estado: <http://localhost:3002/>

En Docker, el navegador consume la API por la ruta `/api` del frontend; Nginx la reenvía al servicio backend dentro de la red de Compose.

Para iniciar en segundo plano, añade `-d`:

```bash
docker compose up --build -d
```

Para detener y eliminar los contenedores y la red:

```bash
docker compose down
```

El secreto JWT se puede configurar mediante `JWT_SECRET` en el entorno o en un archivo `.env` basado en `.env.example`. El valor predeterminado de Compose es solo para desarrollo local.

## Funcionalidades demo

Los formularios de alta de usuarios, perfil inicial obligatorio y solicitud de vacaciones
están documentados en [Usuarios y vacaciones](docs/usuarios-vacaciones.md), incluyendo
relaciones con el SQL, permisos, saldo inicial y calendario hábil de prueba.

- **Plantilla:** empleados de ejemplo agrupados por rol, con cargo, departamento y estado.
- **Licencias y vacaciones:** solicitudes de ejemplo con aprobación/rechazo. Las aprobaciones se reflejan como ausencia cuando su rango incluye la fecha actual.
- **Contratos:** alta asociada a un empleado, vigencias y alertas a 30 días. Se permite renovar o terminar anticipadamente.
- **Postulantes:** lista con filtros por nombre/correo, cargo y estado; permite programar entrevistas con fecha, hora, etapa, empleado entrevistador y modalidad.
- **Mi Cuenta:** usuario ERP de ejemplo asociado a un empleado y actividad reciente.
- **Auditoría (`log`):** acciones de revisión de solicitudes y gestión de contratos, con usuario ERP, empleado asociado, acción y fecha/hora.
- **Desvinculaciones:** vista inicial; el MER todavía no define la entidad necesaria para persistir esos procesos.

Los empleados, usuarios y contratos creados por los formularios se guardan en PostgreSQL. Parte de las solicitudes y datos iniciales siguen siendo demostraciones en memoria. La autenticación es un adaptador local de demostración: al integrar el ERP real habrá que sustituir el usuario sembrado por la validación de su identidad/token, manteniendo el vínculo `usuario` → `empleado` para los logs.

### API inicial

- `POST /auth/login`: recibe `{ "username": "admin", "password": "admin123" }` y devuelve `accessToken` y usuario.
- `GET /hr/dashboard`: devuelve empleados, solicitudes, contratos, logs y cuenta. Requiere `Authorization: Bearer <token>`.
- `POST /hr/employees`: registra a una persona sin crearle una cuenta de acceso.
- `POST /hr/users`: asocia usuario y rol a un empleado existente (también conserva el formato de alta anterior).
- `POST /hr/contracts`: registra un contrato para un empleado existente.
- `GET /hr/applicants`: consulta postulantes y sus entrevistas. Requiere rol Administrador o Jefe RRHH.
- `GET /hr/interviewers`: lista empleados activos que pueden entrevistar.
- `POST /hr/applicants/:id/interviews`: agenda una entrevista para un postulante.
- `POST /hr/requests/:id/decision`: aprueba o rechaza una solicitud.
- `POST /hr/contracts/:id/renew`: renueva un contrato por un año.
- `POST /hr/contracts/:id/terminate`: termina anticipadamente un contrato.

El esquema de postulantes y entrevistas está en `sql/05_postulantes_entrevistas.sql`; ejecútalo en la base de datos RRHH antes de abrir esa sección. El entrevistador se relaciona con `rrhh.empleado` mediante clave foránea. Las postulaciones deben ingresarse desde el proceso que las origine; todavía no existe un formulario público de postulación.

## Estructura

```text
.
├── backend/
│   ├── src/                 # Aplicación NestJS
│   └── Dockerfile
├── frontend/
│   ├── src/                 # Aplicación React
│   ├── Dockerfile
│   └── nginx.conf           # Configuración de Nginx
├── docker-compose.yml
├── package.json             # Workspaces y comandos de raíz
└── package-lock.json
```

## Compilación

Compila ambas aplicaciones para producción:

```bash
npm run build
```

## APIs de integración entre módulos

Consulta [docs/APIS_MODULOS.md](docs/APIS_MODULOS.md) para configurar las credenciales de servicio, listar usuarios elegibles y validar responsables desde otros módulos.
