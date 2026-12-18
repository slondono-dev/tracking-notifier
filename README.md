# tracking-notifier

Microservicio multi-tenant que recibe los cambios de estado de las guías de envío, guarda el historial de cada cliente y le avisa a su sistema por webhook, con reintentos

![CI](https://github.com/slondono-dev/tracking-notifier/actions/workflows/ci.yml/badge.svg)

Versión en inglés: [README.en.md](README.en.md)

## Qué hace

- Registra eventos de estado de una guía (`CREADA`, `EN_RUTA`, `ENTREGADA`, `DEVUELTA`) por tenant
- Es idempotente: si el mismo `eventId` llega dos veces, se guarda una sola vez y se notifica una sola vez
- Rechaza eventos para guías que ya están en un estado final (`ENTREGADA` o `DEVUELTA`).
- Devuelve el estado actual y el historial de la guía en orden cronológico.
- Aísla a los tenants: un cliente nunca puede ver ni cambiar datos de otro.
- Notifica cada evento aceptado al webhook del tenant en segundo plano. Espera máximo 5 segundos por respuesta, reintenta con esperas cada vez más largas y hace máximo 5 intentos. Después la notificación queda en `FAILED` y se puede consultar.

## Stack

Node.js 22, TypeScript, Express 5, PostgreSQL 16, `pg` con SQL a mano (sin ORM), zod para validar, pino para logs en JSON, OpenTelemetry para trazas, vitest y testcontainers para las pruebas.

## Cómo correrlo

Usas Docker Desktop o cualquier engine de Docker y luego aplicas:

```bash
docker compose up --build
```

Esto levanta tres cosas:


`app` - http://localhost:3000 - El servicio 
`postgres` - localhost:5432 - La base de datos (ya inicia con todas las tablas)
`webhook-mock` - http://localhost:4000 - Un webhook de prueba

El webhook de prueba responde distinto según la ruta, para poder ver cada caso de entrega:

| URL | Que hace |
|---|---|
| `http://webhook-mock:4000/hook` | Siempre responde 200 |
| `http://webhook-mock:4000/flaky` | Falla las dos primeras veces de cada evento y luego responde 200 |
| `http://webhook-mock:4000/fail` | Siempre responde 500 |
| `http://webhook-mock:4000/slow` | Responde a los 10 segundos |

### Probarlo

```bash
# 1. Configurar el webhook del tenant
curl -X PUT http://localhost:3000/webhook \
  -H "X-Tenant-Id: tenant-a" -H "Content-Type: application/json" \
  -d '{"url":"http://webhook-mock:4000/flaky"}'

# 2. Registrar un evento
curl -X POST http://localhost:3000/shipments/GUIA-001/events \
  -H "X-Tenant-Id: tenant-a" -H "Content-Type: application/json" \
  -d '{"eventId":"11111111-1111-4111-8111-111111111111","estado":"CREADA","fechaEvento":"2026-01-10T10:00:00Z","observacion":"Recibido en bodega"}'

# 3. Consultar el historial
curl http://localhost:3000/shipments/GUIA-001 -H "X-Tenant-Id: tenant-a"

# 4. Ver la notificación y lo que recibió el webhook de prueba
curl http://localhost:3000/notifications -H "X-Tenant-Id: tenant-a"
docker compose logs webhook-mock
```

Con `/flaky` en los logs se ven tres llamadas para el mismo evento (500, 500, 200) y la notificación termina en `DELIVERED` con 3 intentos

En PowerShell de Windows usa `Invoke-RestMethod` en lugar de `curl`, por ejemplo:

```powershell
Invoke-RestMethod -Method Put -Uri http://localhost:3000/webhook -Headers @{'X-Tenant-Id'='tenant-a'} -ContentType 'application/json' -Body '{"url":"http://webhook-mock:4000/flaky"}'
```

## Cómo correr las pruebas

Necesitas Node.js 22.24 y Docker abierto, porque las pruebas de integración levantan un PostgreSQL real con testcontainers.

```bash
npm ci
npm test
```

El pipeline de CI los corre todos en cada push a main

## API

Todas las peticiones, menos `/health` y `/metrics`, necesitan la cabecera `X-Tenant-Id`. El contrato completo está en [docs/openapi.yaml](docs/openapi.yaml).

| Método y ruta | Para qué | Respuestas |
|---|---|---|
| `POST /shipments/{trackingNumber}/events` | Registrar un evento | 201 nuevo, 200 repetido, 400, 409, 413, 415, 422 |
| `GET /shipments/{trackingNumber}` | Estado actual e historial | 200, 404 |
| `PUT /webhook` | Guardar la URL del webhook del tenant | 200, 400, 413, 415 |
| `GET /webhook` | Consultar la URL del webhook del tenant | 200, 404 |
| `GET /notifications?status=FAILED` | Listar notificaciones, con filtro opcional por estado | 200, 400 |
| `GET /health` | Saber si el servicio está vivo | 200 |
| `GET /metrics` | Cantidad de notificaciones por estado (formato Prometheus) | 200 |

Todos los errores tienen la misma forma:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "The request is not valid", "details": [] } }
```

Códigos: `VALIDATION_ERROR`, `INVALID_JSON`, `INVALID_TENANT` (400), `SHIPMENT_NOT_FOUND`, `WEBHOOK_NOT_CONFIGURED`, `NOT_FOUND` (404), `INVALID_TRANSITION`, `EVENT_CONFLICT`, `LATE_FINAL_EVENT` (409), `PAYLOAD_TOO_LARGE` (413), `UNSUPPORTED_MEDIA_TYPE` (415), `EVENT_IN_FUTURE` (422), `INTERNAL_ERROR` (500).

## Configuración

Todo se configura con variables de entorno en .env.sample están los ejemplos

| Variable | default | Para que |
|---|---|---|
| `PORT` | 3000 | Puerto HTTP |
| `DATABASE_URL` | (obligatoria) | Cadena de conexión a PostgreSQL |
| `LOG_LEVEL` | info | debug, info, warn, error o silent |
| `WEBHOOK_TIMEOUT_MS` | 5000 | Tiempo máximo de espera por la respuesta del webhook |
| `WEBHOOK_MAX_ATTEMPTS` | 5 | Intentos antes de marcar `FAILED` |
| `WEBHOOK_BASE_DELAY_MS` | 1000 | Espera después del primer fallo; se duplica en cada intento |
| `WEBHOOK_MAX_DELAY_MS` | 60000 | Tope de la espera |
| `WORKER_POLL_INTERVAL_MS` | 1000 | Cada cuánto el worker busca notificaciones pendientes |
| `WEBHOOK_SIGNING_SECRET` | (opcional) | Si se define (16 caracteres o más), los webhooks van firmados con HMAC |
| `WORKER_CONCURRENCY` | 5 | Cuántos webhooks se envían al mismo tiempo |
| `TRACING_ENABLED` | false | Si es true, imprime las trazas de OpenTelemetry en la consola |

## Arquitectura

Arquitectura hexagonal

```
src/
  domain/           Reglas de negocio
                    shipment, shipment-status, tracking-event, retry-policy, errors
  application/
    ports/          Interfaces que necesita la aplicación repositorios, unit of work, reloj, envío de webhooks
    use-cases/      register-event, get-shipment-history, configure-webhook, get-webhook,
                    list-notifications, process-pending-notification
  infrastructure/   Adaptadores, la única capa que conoce Express, PostgreSQL y HTTP
    http/           Rutas, esquemas de validación y un único manejador de errores
    postgres/       Pool, migraciones, repositorios, unit of work (transacciones) y métricas
    webhook/        Envío HTTP y firma HMAC
    worker/         Bucle en segundo plano que entrega las notificaciones
    tracing.ts      OpenTelemetry: una traza por petición HTTP y por cada envío de webhook
  main.ts           Composition root: crea los adaptadores y los conecta con los casos de uso
migrations/         Esquema SQL
```

### Cómo fluye un evento

1. `POST /shipments/{trackingNumber}/events` se valida y va al modelo del dominio
2. El caso de uso `RegisterEvent` abre una transacción y adentro hace todo esto: bloquea la guía, revisa la idempotencia, le pregunta al dominio si la transición es válida, guarda la guía y el evento, y deja una fila `PENDING` en la tabla `notification`.
3. Se hace COMMIT y la API responde rapidamente
4. El worker toma las notificaciones pendientes, llama al webhook del tenant y guarda el resultado: `DELIVERED`, un reintento más tarde, o `FAILED` después del último intento

Como el evento y su notificación se guardan en la misma transacción (outbox), un evento aceptado nunca pierde su notificación y un evento rechazado nunca genera una

El modelo de datos está en [docs/database.dbml](docs/database.dbml).

## Decisiones

- **Outbox transaccional en PostgreSQL en lugar de un broker de mensajes.**
- **Idempotencia en dos capas.** El caso de uso revisa primero el `eventId`, y la restricción `UNIQUE (tenant_id, event_id)` es la red de seguridad
- **Una guía se procesa de a una petición a la vez.** Un advisory lock de PostgreSQL sobre tenant más número de guía pone en fila los eventos simultáneos de la misma guía, en especial esto pasa cuando la guia no existe
- **La entrega es "al menos una vez".** Si el receptor procesa el webhook pero su respuesta se pierde, lo va a recibir de nuevo. Cada webhook lleva la cabecera `X-Event-Id` para que el receptor ignore los repetidos
- **Aislamiento por tenant en todas las consultas.** El tenant solo sale de la cabecera `X-Tenant-Id` y todas las consultas SQL filtran por él. Una guía de otro tenant responde 404 y no 403, para no revelar que existe.
- **SQL a mano, sin ORM.** Las consultas importantes quedan explicitas para revisar con cuidado
- **La política de reintentos es una función pura del dominio**, está configurada en las variables de entorno
- **Los logs nunca llevan el cuerpo de la petición.** `observacion` es texto libre y puede traer datos personales. Los logs llevan método, ruta, estado, duración y tenant
- **Código en inglés.** Respeté los nombres de los campos de ejemplo de la prueba en español, pero el código, comentarios y test están en inglés

## Supuestos

Cosas que el enunciado dejó abiertas así que lo decidí

- **Transiciones permitidas.** `CREADA` puede pasar a `EN_RUTA`, `ENTREGADA` o `DEVUELTA`. `EN_RUTA` se puede repetir (pueden existir multiples notificaciones) o pasar a `ENTREGADA` o `DEVUELTA`. Una guía nunca vuelve a ser `CREADA`, y `ENTREGADA` y `DEVUELTA` son finales. Se permite saltar `EN_RUTA` posiblemente existan entregas sin escaneo, que llegan muy rápido, se decide no necesitar obligatorio un en ruta ya que sería un bloqueo para mi `ENTREGADA`
- **El primer evento crea la guía**, sea cual sea su estado, no importa si el primero es `EN_RUTA` lo crea igual
- **Eventos desordenados.** Un evento con fecha más vieja que el último se guarda en el historial y se notifica, pero no cambia el estado actual. Si ese evento atrasado es `ENTREGADA` o `DEVUELTA` se rechaza con 409 `LATE_FINAL_EVENT`, porque el historial mostraría la guía moviéndose después de un estado final. Si la guía ya está en estado final, se rechaza cualquier evento nuevo. Un evento con fecha en el futuro (más de 5 minutos) se rechaza con 422 `EVENT_IN_FUTURE`
- **Mismo `eventId` con datos distintos** responde 409 `EVENT_CONFLICT` en lugar de ignorar la diferencia, interesante para depurar
- **Cualquier respuesta que no sea del grupo 200, un error de red o un timeout cuentan como un intento fallido**
- **El tenant se toma tal como viene en el header** Supongo que tenant debe pasar previamente por otro microservicio que se encargue de autenticar con mucha seguridad


## Qué haría con más tiempo

- Autenticación y autorización, otro microservicio para autenticar el tenant
- Un secreto de firma por cada tenant en lugar de uno solo para todo el servicio, con rotación, la idea es que cada tenant tenga su propia seguridad, así un tenant vulnerable no se vuelve todo el microservicio vulnerable
- Un endpoint para reintentar a mano las notificaciones `FAILED` así podría tener un panel de control para visualizar los f allos en tiempo real y revisar logs
- Paginación en el historial y en la lista de notificaciones, podría usar x50 eventos, la idea sería no sobrecargar la cpu ya que si existieran 1000000 eventos los mostraría todo
- Más métricas como latencia de entrega e intentos por entrega, es más, si existen varios `EN_RUTA` podría aprovechar para realizar análisis de reprocesos
- Límite de peticiones por tenant para evitar DDoS y una política de retención para las notificaciones viejas para evitar llenar muy rápido mi bd y hacer por segmentos los respaldos
- Creé una página web, inspirandome en los colores de Domina, para ejecutar mi propio código y visualizar como funciona mi webhook aplicado a un sitio web común, con más tiempo podría hacer propuestas de diseño para que los usuarios consulten sus guías con facilidad

## Herramientas de IA

Usé github copilot y claude durante toda la prueba como asistente de programación para completar, escribir código y sugerir sintaxis. Me ayudó a entender, escribir y explicar el código y a poder traducir todo al inglés, también me apoyé de google translator, aún me cuestan algunas palabras (soy fiel creyente de que es necesario manejar todo en inglés para poder escalarlo y poder permitir trabajo colaborativo sin importar el país). 
