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

### ERP completo (todos los módulos)

`docker-compose.erp.yml` levanta los ocho módulos. Requiere que los repos de los demás módulos estén clonados como carpetas hermanas de `Lesgo-RRHH` (`../CRM-SisT2`, `../ERP-Logistica`, `../LesGo-ECommerce`, `../Modulo-finanzas`, `../postventa`, `../Proyecto-SI-2`, `../compras_SI2`), cada uno con su `.env`:

```bash
docker compose -f docker-compose.erp.yml up -d --build
```

Portal RRHH en <http://localhost:8081>; CRM :5173, E-Commerce :8082, Finanzas :8083, Logística :8084, Inventario :8085, Compras :8086 y Postventa :5181.

Para detener y eliminar los contenedores y la red:

```bash
docker compose down
```

El secreto JWT se puede configurar mediante `JWT_SECRET` en el entorno o en un archivo `.env` basado en `.env.example`. El valor predeterminado de Compose es solo para desarrollo local.

## Funcionalidades

Los formularios de alta de usuarios, perfil inicial obligatorio y solicitud de vacaciones
están documentados en [Usuarios y vacaciones](docs/usuarios-vacaciones.md), incluyendo
relaciones con el SQL, permisos, saldo inicial y calendario hábil de prueba.

- **Indicadores:** KPIs estratégicos y tácticos (rotación, ausentismo, costo de nómina, tiempos de respuesta, etc.) calculados desde la BD; solo Administrador y Jefe RRHH. Ver [KPIs y Power BI](docs/KPIS_Y_POWERBI.md).
- **Plantilla:** empleados de ejemplo agrupados por rol, con cargo, departamento y estado.
- **Licencias y vacaciones:** solicitudes y decisiones persistidas; cada empleado consulta sus solicitudes y RRHH consulta la bandeja del equipo.
- **Contratos:** alta, consulta, renovación y término anticipado persistidos. Los cargos del contrato se vinculan mediante `contrato_cargo`; el salario acordado se guarda en `contrato.sueldo_base`.
- **Postulantes:** alta, filtros, cambio de estado y entrevistas persistidos.
- **Mi Cuenta:** perfil y actividad consultada desde la auditoría SQL.
- **Desvinculaciones:** registro persistido con empleado, contrato opcional, motivo y fecha efectiva.
- **Liquidaciones:** alta y aprobación/rechazo persistidos para su integración con Finanzas.
- **Usuarios y roles:** creación y gestión en vistas separadas; la asignación conserva varios roles y permite filtrarlos por módulo.

Las cuentas del modo de demostración usan datos en memoria. Las cuentas autenticadas contra PostgreSQL operan sobre registros persistidos; no se inyectan empleados o solicitudes ficticios en su dashboard.

### API inicial

- `POST /auth/login`: recibe `{ "username": "admin", "password": "admin123" }` y devuelve `accessToken` y usuario.
- `GET /hr/dashboard`: devuelve empleados, solicitudes, contratos, logs y cuenta. Requiere `Authorization: Bearer <token>`.
- `POST /hr/employees`: registra a una persona sin crearle una cuenta de acceso.
- `POST /hr/users`: asocia usuario y rol a un empleado existente (también conserva el formato de alta anterior).
- `POST /hr/contracts`: registra un contrato para un empleado existente.
- `GET /hr/kpis`: KPIs, serie mensual y desglose por departamento (rol Administrador o Jefe RRHH).
- `GET /hr/applicants`: consulta postulantes y sus entrevistas. Requiere rol Administrador o Jefe RRHH.
- `GET /hr/interviewers`: lista empleados activos que pueden entrevistar.
- `POST /hr/applicants/:id/interviews`: agenda una entrevista para un postulante.
- `POST /hr/requests/:id/decision`: aprueba o rechaza una solicitud.
- `GET, POST /hr/terminations`: consulta y registra procesos de desvinculación (solo RRHH).
- `GET, POST /hr/liquidaciones`: consulta y registra solicitudes para Finanzas.
- `POST /hr/contracts/:id/renew`: renueva un contrato por un año.
- `POST /hr/contracts/:id/terminate`: termina anticipadamente un contrato.

Ejecuta los scripts SQL en orden (sin `psql`: `node backend/scripts/run-sql.cjs sql/<archivo>.sql`). En bases existentes, aplica las migraciones pendientes, incluyendo `sql/10_postulante_empleado.sql`, que habilita el estado `Contratado` para postulantes incorporados como empleados. `sql/11_carga_masiva_empleados.sql` carga 120 empleados con historia (reversible con `sql/11b_revertir_carga_masiva.sql`) y `sql/12_kpis_vistas.sql` crea el catálogo de KPIs y las vistas `rrhh.vw_kpi_*` que usan la app y Power BI. El backend no ejecuta migraciones automáticamente. Para el esquema actual, cada cargo pertenece a un departamento que identifica el área/módulo, y los cargos asignados al contrato se guardan en `contrato_cargo`. El sueldo acordado se ingresa en el contrato porque el esquema no contiene una tarifa por cargo ni un catálogo de actividades remuneradas. El entrevistador se relaciona con `rrhh.empleado` mediante clave foránea.

## Pruebas

```bash
npm run test:kpis
```

Compila el backend y prueba la carga masiva, los KPIs y `GET /hr/kpis` contra la BD de `backend/.env`; lo que escriben las pruebas se revierte con `ROLLBACK`.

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
