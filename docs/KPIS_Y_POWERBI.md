# KPIs de RRHH y dashboard en Power BI

Este documento cubre tres requisitos del módulo:

1. **Carga de ≥ 100 registros en una tabla crítica** → `sql/11_carga_masiva_empleados.sql`
2. **KPIs definidos y vinculados a datos del módulo** → `sql/12_kpis_vistas.sql`, `GET /hr/kpis` y la sección **Indicadores** de la app
3. **Dashboard en Power BI con vista táctica y estratégica** → se conecta a las vistas `rrhh.vw_kpi_*` (pasos abajo)

## 1. Carga masiva

**Tabla crítica:** `rrhh.empleado`. Es el maestro del ERP: de ella dependen contratos, ausencias, liquidaciones, usuarios y las APIs que consumen los demás módulos.

| Tabla | Registros cargados |
|---|---:|
| `rrhh.empleado` | 120 (102 activos, 18 egresados) |
| `rrhh.contrato` + `rrhh.contrato_cargo` | 120 + 120 |
| `rrhh.desvinculacion` | 18 (finalizadas) |
| `rrhh.solicitud_ausencia` | ~150 (históricas y 14 pendientes) |
| `rrhh.postulante` | 60 |

- Los empleados ingresan entre 2023-01 y 2026-11. Así hay tendencia mensual para los indicadores.
- Los RUT van de `30000001` a `30000120`, con dígito verificador válido. Todos los correos usan el dominio `@carga.lesgo.cl`, que sirve de marca de la carga.
- **No afecta a los otros módulos:** los empleados cargados no tienen `usuario` ni `empleado_rol`, así que no aparecen en `/hr/modules/{modulo}/users` ni pueden iniciar sesión. Tampoco se crean liquidaciones, para que Finanzas no reciba pagos ficticios.
- **Idempotente:** si la carga ya existe, el script no inserta nada.
- **Reversible:** `sql/11b_revertir_carga_masiva.sql` borra solo lo marcado. Se detiene sin borrar nada si algún dato real quedó colgando de esos empleados.

```bash
node backend/scripts/run-sql.cjs sql/11_carga_masiva_empleados.sql sql/12_kpis_vistas.sql
```

## 2. KPIs

El catálogo vive en la tabla `rrhh.kpi_definicion` (fórmula, meta, sentido, frecuencia y fuente). La vista `rrhh.vw_kpi_valores` calcula el valor actual de cada KPI y lo compara con su meta.

**Reglas de cálculo**
- **Fecha de referencia:** hoy, en hora de Chile (`America/Santiago`).
- **Departamento:** el del cargo del contrato más reciente.
- **Egreso:** fecha de la desvinculación finalizada; si no hay, el fin del último contrato.
- **Días hábiles:** de lunes a viernes, sin descontar feriados.

### Vista estratégica (gerencia, tendencia anual)

| KPI | Fórmula | Meta |
|---|---|---|
| Dotación activa | empleados con estado `activo` | informativo |
| Tasa de rotación anual | egresos de 12 meses / dotación promedio × 100 | ≤ 15 % |
| Retención de nuevos ingresos | ingresos de 12 meses aún activos / ingresos de 12 meses × 100 | ≥ 85 % |
| Costo de nómina mensual | Σ `sueldo_base` de contratos activos | informativo |
| Sueldo base promedio | promedio de `sueldo_base` de contratos activos | informativo |
| Antigüedad promedio | promedio de (hoy − `fecha_ingreso`) en años | ≥ 2 años |
| Efectividad de selección | (seleccionados + contratados) / (seleccionados + contratados + rechazados) × 100 | ≥ 20 % |

### Vista táctica (operación de RRHH, mes a mes)

| KPI | Fórmula | Meta |
|---|---|---|
| Tasa de ausentismo | días hábiles de licencias y permisos (sin vacaciones) / (dotación × días hábiles) × 100, último mes cerrado | ≤ 3 % |
| Solicitudes pendientes | solicitudes en estado `pendiente` | ≤ 10 |
| Tiempo promedio de respuesta | promedio de (`fecha_decision` − `fecha_solicitud`), últimos 90 días | ≤ 2 días |
| Tasa de aprobación | aprobadas / resueltas × 100, últimos 90 días | ≥ 80 % |
| Contratos por vencer | contratos activos que terminan en los próximos 30 días | ≤ 5 |
| Postulantes en proceso | estado Recibido, En revisión o Entrevista | informativo |
| Liquidaciones pendientes | `estado_aprobacion = pendiente` | 0 |
| Horas extra | Σ horas del último mes cerrado | informativo |

Para cambiar una meta, edita `sql/12_kpis_vistas.sql` y vuelve a ejecutarlo. El script es idempotente.

### Dónde se ven

- **App:** sección **Indicadores** (solo Administrador y Jefe RRHH), con pestañas *Vista estratégica* y *Vista táctica*.
- **API:** `GET /hr/kpis` con JWT. Devuelve `kpis`, `monthly` (12 meses cerrados más el mes en curso) y `departments`.
- **Power BI:** usa las mismas vistas, así que las cifras coinciden con las de la app.

## 3. Dashboard en Power BI

**El proyecto ya está armado en [`powerbi/RRHH_KPIs.pbip`](../powerbi/RRHH_KPIs.pbip)** (formato Power BI Project). Contiene el modelo (`RRHH_KPIs.SemanticModel`) y el reporte de 2 páginas (`RRHH_KPIs.Report`).

### Abrirlo

Requisitos: Power BI Desktop (se probó con la versión 2.160, de noviembre de 2026) y un `backend/.env` completo.

1. Desde la raíz del repo, ejecuta:

   ```bash
   npm run powerbi:config
   ```

   Copia `PGHOST` y `PGDATABASE` de `backend/.env` a la conexión del modelo. El repo es público, así que esos datos **no se guardan en Git**: en el repo los parámetros tienen el marcador `ejecuta: npm run powerbi:config`.
2. Haz doble clic en `powerbi/RRHH_KPIs.pbip`.
3. Pulsa **Inicio → Actualizar**. La primera vez Power BI pide credenciales:
   - elige la pestaña **Base de datos**;
   - ingresa `PGUSER` y `PGPASSWORD` de `backend/.env`;
   - pulsa **Conectar**.

   La contraseña nunca queda en el proyecto: Power BI la guarda cifrada en cada equipo.

Si al actualizar aparece un error con el texto `ejecuta: npm run powerbi:config`, falta el paso 1.

### Antes de hacer commit de cambios en `powerbi/`

```bash
npm run powerbi:limpiar
```

Vuelve a poner el marcador en lugar del servidor y la base. Hazlo siempre antes de un commit de `powerbi/`, también si guardaste el dashboard desde Power BI.

La caché de datos (`.pbi/cache.abf`) y la configuración local están en `powerbi/.gitignore`. El repo guarda solo la definición del dashboard, no los datos.

El resto de esta sección describe cómo está construido el dashboard, por si hay que modificarlo o rehacerlo a mano.

### Vistas disponibles para el modelo

| Vista | Grano | Uso |
|---|---|---|
| `rrhh.vw_kpi_valores` | 1 fila por KPI | Tarjetas de valor vs. meta |
| `rrhh.vw_kpi_mes` | 1 fila por mes | Dimensión calendario |
| `rrhh.vw_kpi_dotacion_mensual` | mes × departamento | Dotación, ingresos, egresos, costo y días disponibles |
| `rrhh.vw_kpi_ausentismo_mensual` | mes × departamento × tipo | Días hábiles de ausencia |
| `rrhh.vw_kpi_solicitudes` | 1 fila por solicitud | Tiempo de respuesta, aprobación y pendientes |
| `rrhh.vw_kpi_postulantes` | 1 fila por postulante | Embudo de selección |
| `rrhh.vw_kpi_empleado` | 1 fila por empleado | Antigüedad, tramos y sueldo |
| `rrhh.vw_kpi_contratos_por_vencer` | 1 fila por contrato | Alertas de los próximos 90 días |

### Conexión

1. Abre Power BI Desktop y ve a **Obtener datos → Base de datos PostgreSQL**.
2. Completa:
   - **Servidor:** el valor de `PGHOST` de `backend/.env`.
   - **Base de datos:** el valor de `PGDATABASE`.
   - **Modo:** *Importar*. Neon suspende la base si está inactiva, y *DirectQuery* la despertaría en cada interacción.
3. Credenciales: pestaña **Base de datos**, con usuario y contraseña de la BD. Neon exige SSL; Power BI lo usa por defecto.
4. En el navegador de objetos, selecciona del esquema `rrhh` las 8 vistas `vw_kpi_*` y pulsa **Cargar**.

> Lo recomendable es pedirle al administrador de la BD un usuario **solo de lectura** para Power BI: `GRANT USAGE ON SCHEMA rrhh` y `GRANT SELECT` sobre las vistas `vw_kpi_*`. Así el dashboard no usa las credenciales del backend.

### Modelo

Relaciones (de muchos a uno, filtro en un solo sentido):

- `vw_kpi_dotacion_mensual[mes]` → `vw_kpi_mes[mes]`
- `vw_kpi_ausentismo_mensual[mes]` → `vw_kpi_mes[mes]`
- `vw_kpi_solicitudes[mes_solicitud]` → `vw_kpi_mes[mes]`
- `vw_kpi_postulantes[mes_postulacion]` → `vw_kpi_mes[mes]`

Crea una tabla calculada de departamentos y relaciónala con el campo `departamento` de dotación, ausentismo y solicitudes:

```DAX
Departamento =
DISTINCT (
    UNION (
        SELECTCOLUMNS ( vw_kpi_dotacion_mensual, "departamento", vw_kpi_dotacion_mensual[departamento] ),
        SELECTCOLUMNS ( vw_kpi_ausentismo_mensual, "departamento", vw_kpi_ausentismo_mensual[departamento] )
    )
)
```

### Medidas DAX

Créalas en una tabla de medidas vacía llamada `Medidas`:

```DAX
Dotación = CALCULATE ( SUM ( vw_kpi_dotacion_mensual[dotacion_fin] ), LASTDATE ( vw_kpi_mes[mes] ) )
Ingresos del mes = SUM ( vw_kpi_dotacion_mensual[ingresos] )
Egresos del mes = SUM ( vw_kpi_dotacion_mensual[egresos] )
Dotación promedio =
    AVERAGEX (
        VALUES ( vw_kpi_mes[mes] ),
        ( CALCULATE ( SUM ( vw_kpi_dotacion_mensual[dotacion_inicio] ) )
          + CALCULATE ( SUM ( vw_kpi_dotacion_mensual[dotacion_fin] ) ) ) / 2
    )
Rotación % = DIVIDE ( [Egresos del mes], [Dotación promedio] )
Costo nómina = CALCULATE ( SUM ( vw_kpi_dotacion_mensual[costo_nomina] ), LASTDATE ( vw_kpi_mes[mes] ) )
Costo por persona = DIVIDE ( [Costo nómina], [Dotación] )
Días de ausencia =
    CALCULATE ( SUM ( vw_kpi_ausentismo_mensual[dias_habiles_ausencia] ), vw_kpi_ausentismo_mensual[es_vacaciones] = FALSE () )
Ausentismo % = DIVIDE ( [Días de ausencia], SUM ( vw_kpi_dotacion_mensual[dias_habiles_disponibles] ) )
Solicitudes pendientes = CALCULATE ( COUNTROWS ( vw_kpi_solicitudes ), vw_kpi_solicitudes[resultado] = "Pendiente" )
Tiempo de respuesta (días) = AVERAGE ( vw_kpi_solicitudes[dias_respuesta] )
Tasa de aprobación % =
    DIVIDE (
        CALCULATE ( COUNTROWS ( vw_kpi_solicitudes ), vw_kpi_solicitudes[resultado] = "Aprobada" ),
        CALCULATE ( COUNTROWS ( vw_kpi_solicitudes ), vw_kpi_solicitudes[resultado] IN { "Aprobada", "Rechazada" } )
    )
Efectividad de selección % =
    DIVIDE (
        CALCULATE ( COUNTROWS ( vw_kpi_postulantes ), vw_kpi_postulantes[estado] IN { "Seleccionado", "Contratado" } ),
        CALCULATE ( COUNTROWS ( vw_kpi_postulantes ), vw_kpi_postulantes[estado] IN { "Seleccionado", "Contratado", "Rechazado" } )
    )
```

Formatea `Rotación %`, `Ausentismo %`, `Tasa de aprobación %` y `Efectividad de selección %` como porcentaje, y `Costo nómina` como moneda CLP.

### Página 1: «Vista estratégica»

Audiencia: gerencia. Pregunta: *¿cómo evoluciona la plantilla y cuánto cuesta?*

| Zona | Visual | Campos |
|---|---|---|
| Fila superior | 4 **tarjetas** | `Dotación`, `Rotación %` (últimos 12 meses), `Costo nómina`, `Efectividad de selección %` |
| Centro izq. | **Columnas** | Eje `vw_kpi_mes[periodo]`; valor `Dotación` |
| Centro der. | **Columnas** | Eje `vw_kpi_mes[periodo]`; valor `Costo nómina` |
| Abajo izq. | **Barras horizontales** | Eje `Departamento`; valor `Dotación` |
| Abajo der. | **Tabla** | `vw_kpi_valores` filtrada por `nivel = "estrategico"`: nombre, valor, meta, cumple_meta |

- **Segmentaciones:** rango de `vw_kpi_mes[mes]` (12 meses por defecto) y `Departamento`.
- **Formato condicional** en `cumple_meta`: icono ✓ o ! más el texto, no solo color.

### Página 2: «Vista táctica»

Audiencia: equipo de RRHH. Pregunta: *¿qué hay que atender este mes?*

| Zona | Visual | Campos |
|---|---|---|
| Fila superior | 4 **tarjetas** | `Ausentismo %` (último mes cerrado), `Solicitudes pendientes`, `Tiempo de respuesta (días)`, `Tasa de aprobación %` |
| Centro izq. | **Columnas** + línea de constante 3 % (panel *Análisis*) | Eje `vw_kpi_mes[periodo]`; valor `Ausentismo %` |
| Centro der. | **Barras apiladas al 100 %** | Eje `vw_kpi_mes[periodo]`; leyenda `vw_kpi_solicitudes[resultado]` |
| Abajo izq. | **Embudo** | `vw_kpi_postulantes[estado]` ordenado por `orden_etapa`; valor: recuento |
| Abajo der. | **Tabla** | `vw_kpi_contratos_por_vencer`: nombre, departamento, fecha_fin, dias_restantes |

- **Segmentaciones:** `Departamento` y `vw_kpi_solicitudes[tipo_ausencia]`.

### Publicación

- Guarda el archivo como `powerbi/RRHH_KPIs.pbix`.
- Para actualizar los datos: **Inicio → Actualizar**.
- Si lo publicas en el servicio de Power BI, configura la actualización programada con las mismas credenciales. Neon es accesible por Internet, así que no hace falta una puerta de enlace.

## Pruebas

```bash
npm run test:kpis
```

Compila el backend y ejecuta `backend/test/kpis.cjs` (20 pruebas) contra la BD de `backend/.env`. Todo lo que escriben las pruebas ocurre dentro de transacciones que se revierten. Cubren:

- **Carga:** cantidad de registros, RUT válidos, integridad de contratos, egresos y ausencias, que la carga no afecte a otros módulos, idempotencia y reversión.
- **KPIs:** catálogo, valores contra los datos de origen, lógica de metas, días hábiles y que los KPIs cambien al insertar registros nuevos.
- **Endpoint:** respuestas 401, 403 y 200, y que los valores coincidan con la vista.
