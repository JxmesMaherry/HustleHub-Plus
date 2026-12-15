# HustleHub+ System Architecture

**INSY7314 Portfolio of Evidence: Part 3**

HustleHub+ is an implemented MERN freelance marketplace. Clients browse and
book gigs, freelancers manage their own gigs and view bookings and income,
and administrators inspect users and bookings and remove gigs.

React, Express, Mongoose and MongoDB are implemented components. The
application uses persistent database records instead of the Part 1 in-memory
user store. Payments are simulated; no card details or payment gateway are used.

Part 3 adds server-side session revocation, booking replay protection, an
illustrative tax estimate, structured logging, non-root Docker images for the
API and frontend, and a GitHub Actions pipeline. Local Compose runs a MongoDB
replica set and can add Grafana and Loki for monitoring. The threats and
controls are mapped in the [threat-to-control review](../security/threat-control-review.md).

The main diagram is also available as
[Mermaid source](hustlehub-architecture.mmd).

## System Architecture

The diagram shows component relationships and the main request paths. Middleware
order varies by route; the exact sequences are recorded below. Ownership checks
are performed in controllers and database queries, rather than by a separate
ownership middleware.

```mermaid
flowchart TB
    subgraph BROWSER["Browser boundary: untrusted client"]
        ACTORS["Client / Freelancer / Admin"]
        REACT["React / React Router"]
        SESSION["AuthContext / sessionStorage JWT"]
        ACTORS --> REACT
        REACT <--> SESSION
    end

    TOOLS["Postman CLI / Playwright / curl"]
    HTTPS{{"API boundary: HTTPS / TLS"}}

    subgraph HOST["Docker host: ports bound to 127.0.0.1"]
        NGINX["Client container: Nginx, non-root, built React app"]

        subgraph SERVER["API container: Node.js / Express, non-root"]
            HEADERS["Helmet / API CSP / restricted CORS"]
            BODY["JSON parsing: 10kb body limit"]
            ROUTES["Express route selection"]
            AUTH["Register / login: rate limits and input checks"]
            JWT["Protected routes: JWT verification and session-version check"]
            RBAC["Role authorisation"]
            INPUT["Route-specific limits, sanitisation and validation"]
            CTRL["Controllers: ownership and booking replay protection"]
            CREDENTIALS["bcrypt / JWT issuing / sign-out revocation"]
            INCOME["Income and illustrative tax"]
            MONGOOSE["Mongoose models, queries and transactions"]
            ERRORS["Controlled 404 and error handlers"]
            LOGGER["Structured event logger: allowlisted fields"]

            HEADERS --> BODY --> ROUTES
            ROUTES -->|"Registration / login"| AUTH
            ROUTES -->|"Protected routes"| JWT
            ROUTES -->|"Public gig reads"| CTRL
            AUTH --> CTRL
            JWT -->|"Account profile / sign-out"| CTRL
            JWT -->|"Role-restricted routes"| RBAC
            RBAC -->|"Where configured"| INPUT
            RBAC -->|"Reads and deletes"| CTRL
            INPUT --> CTRL
            CTRL --> CREDENTIALS
            CTRL --> INCOME --> MONGOOSE
            CTRL -->|"Other database operations"| MONGOOSE
            JWT -->|"Live user, role and session version"| MONGOOSE
            BODY -->|"Parsing errors"| ERRORS
            ROUTES -->|"Unmatched routes"| ERRORS
            CTRL -->|"Forwarded failures"| ERRORS
            ROUTES -.->|"Request outcomes"| LOGGER
            ERRORS -.-> LOGGER
        end
    end

    DBBOUNDARY{{"Database boundary: private Docker network"}}
    subgraph DATA["Persistent data: Docker volume"]
        MONGO[("MongoDB replica set: hustlehub")]
    end

    LOGBOUNDARY{{"Log boundary: private Docker network"}}
    subgraph MONITOR["Monitoring: optional local Grafana"]
        LOKI["Loki logs and security dashboard"]
    end

    subgraph PIPE["Delivery pipeline: GitHub"]
        REPO["Repository: main and feature branches"]
        GHA["GitHub Actions: tests, audit, Docker integration"]
        SONAR["Optional SonarCloud quality gate"]
        GATE["CI gate"]
        REPO --> GHA
        GHA -.-> SONAR
        GHA --> GATE
        SONAR --> GATE
    end

    REACT -->|"Loads the app"| NGINX
    REACT -->|"HTTPS API requests"| HTTPS
    TOOLS -->|"HTTPS API requests"| HTTPS
    HTTPS --> HEADERS
    MONGOOSE --> DBBOUNDARY --> MONGO
    LOGGER -.-> LOGBOUNDARY --> LOKI

    classDef default fill:#111111,stroke:#737373,color:#f5f5f5
    classDef boundary fill:#080808,stroke:#d4d4d4,stroke-width:2px,color:#ffffff
    class HTTPS,DBBOUNDARY,LOGBOUNDARY boundary
    style BROWSER fill:#0a0a0a,stroke:#525252,color:#f5f5f5
    style HOST fill:#050505,stroke:#3f3f3f,color:#f5f5f5
    style SERVER fill:#0a0a0a,stroke:#525252,color:#f5f5f5
    style DATA fill:#0a0a0a,stroke:#525252,color:#f5f5f5
    style MONITOR fill:#0a0a0a,stroke:#525252,color:#f5f5f5
    style PIPE fill:#0a0a0a,stroke:#525252,color:#f5f5f5
    linkStyle default stroke:#a3a3a3,color:#a3a3a3
```

All component boxes represent implemented components. Outlined diamonds identify
trust boundary crossings. The browser remains untrusted even after login.

The diagram shows the Docker Compose deployment. In native development the
Vite dev server replaces the client container and the API runs directly on the
host with the same controls. Dashed arrows are best-effort log events: a failed
log delivery never changes an API result. The delivery pipeline is separate from
the running system: it tests both images in a disposable stack and runs the
quality gate before changes reach `dev`.

### Local Assessment Configuration

| Setting | Configuration |
|---|---|
| React frontend | `http://localhost:5173`, served by Vite |
| Backend API | `https://localhost:4000` when `USE_HTTPS=true` |
| Allowed browser origin | `CLIENT_ORIGIN`, normally `http://localhost:5173` |
| Frontend API origin | `VITE_API_URL`, normally `https://localhost:4000` |
| Database | MongoDB 8 replica set, database `hustlehub`, stored in a named Docker volume |
| Local TLS files | Paths supplied through `SSL_KEY_PATH` and `SSL_CERT_PATH` |
| Docker Compose | Client (Nginx) on `127.0.0.1:5173`, API on `127.0.0.1:4000`; secrets from the repository-root `.env`; certificate generated into a named volume |
| CI stack | `compose.ci.yaml`: disposable MongoDB replica set with no published port and generated secrets |
| Log delivery | Optional `GRAFANA_LOKI_URL`, `GRAFANA_LOKI_USER` and `GRAFANA_LOKI_TOKEN`; stdout only when unset |

The API connects to MongoDB before accepting requests. A missing configuration
or failed database connection prevents startup. The database name comes from
`MONGO_URI`; it is not hard-coded in the connection function. The assessment
connection must select `hustlehub`, not `test`.

The frontend document is served separately from the HTTPS API. Helmet applies
CSP to API responses. The Nginx client container sends `X-Content-Type-Options`,
`X-Frame-Options` and `Referrer-Policy`, but no Content-Security-Policy for the
React document. This gap is recorded as residual risk R05 in the threat review.

## Components and Responsibilities

| Layer | Implementation | Responsibility |
|---|---|---|
| Presentation | `client/src/App.jsx`, `client/src/pages/`, `client/src/components/` | React screens, forms, marketplace browsing and role-aware navigation. |
| Session | `client/src/context/AuthContext.jsx` | Login state, session restoration, logout and protection against stale asynchronous responses. |
| API transport | `client/src/services/api.js` | Requests to the configured API origin, Bearer tokens, timeouts and safe error messages. |
| Application entry | `api/index.js` | Database-dependent startup, HTTPS, Helmet, CORS, JSON parsing, route mounting and final error handlers. |
| Routes | `api/routes/` | Endpoint definitions and route-specific middleware order. |
| Middleware | `api/middleware/` | JWT verification, role checks, rate limits, input sanitisation and request validation. |
| Controllers | `api/controllers/` | Authentication, gig ownership, bookings, income and administrator operations. |
| Models | `api/models/` | User, Gig, Booking and Transaction schemas, indexes and database operations through Mongoose. |
| Database connection | `api/config/db.js` | Connects Mongoose using the server-side `MONGO_URI`. |
| Authentication utilities | `api/utils/password.js`, `api/utils/token.js` | bcrypt password operations and JWT signing and verification. |
| Logging | `api/utils/logger.js`, `api/utils/lokiTransport.js`, `api/middleware/requestContext.js` | Allowlisted JSON events, server request IDs and optional local Loki or native Grafana Cloud delivery. |
| Containers | `api/Dockerfile`, `client/Dockerfile`, `client/nginx/`, `compose.yaml`, `compose.ci.yaml`, `docker/` | Non-root images, local certificate provisioning and the disposable CI database. |
| Delivery pipeline | `.github/workflows/ci.yml`, `scripts/ci/`, `sonar-project.properties` | Tests, dependency audits, Docker integration suites and the blocking quality gate. |

## Trust Boundaries

| Boundary | What crosses it | Controls and responsibility |
|---|---|---|
| Browser to API | Requests, credentials and Bearer JWTs | HTTPS protects API traffic. The backend treats browser state, roles, identifiers and request bodies as untrusted. |
| Browser origin | Cross-origin browser requests | CORS advertises only the configured `CLIENT_ORIGIN`. It restricts browser response access; it does not authenticate callers or prevent direct API requests. |
| Request parsing | JSON body to route logic | The global 10kb limit and controlled JSON parsing run before route-specific middleware. |
| Identity | Bearer token to authenticated identity | `protect` verifies signature and expiry, then reloads the user and requires the stored role and session version to match the token before populating `req.auth`. Missing, malformed, invalid, expired or revoked tokens receive `401`. |
| Permission and ownership | Authenticated identity to a protected operation | `authorizeRoles` rejects the wrong role with `403`. Controllers derive ownership from verified identity and constrain database queries. |
| Application to database | Validated queries and writes | Mongoose schemas and indexes provide a further validation layer. Database access configuration stays server-side. Stored user content remains untrusted when displayed. A unique `{ client, requestKey }` index and a transaction stop a replayed booking from creating duplicate financial records. |
| API to browser | Account data, results and errors | Responses explicitly select safe fields. Controlled handlers prevent internal error details from reaching clients. React renders application text through JSX. |
| API to Loki | Structured log events | Docker network for local Loki, or HTTPS with a write-only token for the optional native cloud transport. The API sends only allowlisted events. |
| Container to host | Published ports and the certificate volume | Both images run as non-root users, ports bind to `127.0.0.1`, and the private key stays in a volume readable only by the API user. |
| Source code to delivery pipeline | Commits, dependencies, actions and the Sonar token | Actions pinned to commit SHAs, read-only permissions, generated CI secrets, high/critical dependency audit and a blocking quality gate. Fork pull requests never receive the Sonar token. |

The database connection belongs to the backend. The frontend never receives an
database connection string or connects directly to MongoDB.

## Request Processing

Normal routed requests pass through Helmet, CORS and `express.json` before their
route middleware. CORS preflight requests may be answered before route logic.
Middleware can return a controlled rejection without reaching a controller.

| Operation | Route-specific order after the global middleware |
|---|---|
| Register | Registration limiter → sanitise `fullName` → registration validation → controller. |
| Login | Login limiter → credential validation → controller. |
| Current account | JWT verification → controller lookup of the current user. |
| Public gig reads | Controller, including ObjectId validation for an individual gig. |
| Create or update a gig | JWT verification → freelancer role → sanitise gig text → gig validation → controller. Update ownership is included in the database query. |
| Read or delete own gigs | JWT verification → freelancer role → controller with ownership filters and identifier checks where required. |
| Create a booking | JWT verification → client role → booking limiter → booking validation → controller and database transaction. |
| Read bookings or income | JWT verification → required role → controller with account-scoped queries or aggregation. |
| Administrator operations | JWT verification → admin role → controller, including identifier validation for gig removal. |

Sanitisation removes markup and unsafe control characters from selected
plain-text fields. Validation then checks types, lengths, formats, permitted
roles and fields. Passwords are not altered by text sanitisation. Booking bodies
accept only `gigId`; client, freelancer and amount overrides are rejected.

### Rate Limiting

| Endpoint | Limit | What counts |
|---|---|---|
| `POST /api/auth/register` | 10 requests per hour | Registration attempts. |
| `POST /api/auth/login` | 5 failed requests per 15 minutes | Successful login responses do not consume the allowance. Once exhausted, further attempts are blocked until reset. |
| `POST /api/bookings` | 10 requests per 15 minutes | Attempts that pass JWT and client-role checks, including invalid booking bodies. |

Limiters use the request IP and an in-memory store. They return controlled `429`
responses and standard rate-limit headers. `Retry-After` is exposed through CORS
so the React client can read it. These counters are separate from persistent
application data and reset when the API process restarts.

## API Access and Ownership

| Method and path | Access | Enforcement |
|---|---|---|
| `GET /`, `GET /health` | Public | API information and health response. |
| `POST /api/auth/register` | Public | Registration allows only `client` or `freelancer`. |
| `POST /api/auth/login` | Public | Valid credentials required to issue a JWT. |
| `POST /api/auth/logout` | Any authenticated role | Atomically increments the session version, revoking every earlier token. |
| `GET /api/auth/me` | Any authenticated role | Returns safe details for the current database user. |
| `GET /api/gigs`, `GET /api/gigs/:id` | Public | Only active gigs are returned. |
| `GET /api/gigs/mine` | Freelancer | Returns all gigs owned by the authenticated freelancer, including inactive gigs. |
| `POST /api/gigs` | Freelancer | Owner is set from `req.auth.id`. |
| `PUT /api/gigs/:id`, `DELETE /api/gigs/:id` | Freelancer | Query includes both gig ID and authenticated freelancer ID. |
| `POST /api/bookings` | Client | Client comes from the JWT; freelancer and price come from the active gig. A UUID v4 `Idempotency-Key` is required; a replay returns the original booking. |
| `GET /api/bookings/mine` | Client | Query is restricted to the authenticated client. |
| `GET /api/bookings/:id` | Booking participant | Query includes the booking ID and the caller’s ID in their authenticated role. |
| `PATCH /api/bookings/:id/status` | Booking participant with permission for the action | Checks the caller’s role, booking ownership, and current status before changing the booking. |
| `GET /api/bookings/freelancer` | Freelancer | Query is restricted to the authenticated freelancer. |
| `GET /api/income/me` | Freelancer | Aggregates only that freelancer's confirmed transactions, including year-to-date income and the illustrative tax estimate. |
| `GET /api/admin/users` | Admin | Returns explicitly selected safe account fields. |
| `GET /api/admin/bookings` | Admin | Returns platform booking records. |
| `DELETE /api/admin/gigs/:id` | Admin | May remove a gig regardless of owner. |

Cross-owner gig modification and booking lookup return `404`, using the
same response as a missing record. Administrator gig deletion is an explicitly
authorised exception to freelancer ownership restrictions. Public registration
cannot create an administrator account.

## Persistent Data Model

The diagram shows the main stored fields and logical relationships. Mongoose
uses ObjectId references; these are not relational foreign-key constraints.
`FK` marks a reference field in this diagram.

```mermaid
erDiagram
    User ||--o{ Gig : "owns as freelancer"
    User ||--o{ Booking : "places as client"
    User ||--o{ Booking : "receives as freelancer"
    User ||--o{ Transaction : "linked as client"
    User ||--o{ Transaction : "earns as freelancer"
    Gig ||--o{ Booking : "booked service"
    Booking ||--o| Transaction : "simulated payment"

    User {
        ObjectId _id PK
        string fullName
        string email UK
        string passwordHash
        string role
        datetime createdAt
        datetime updatedAt
    }

    Gig {
        ObjectId _id PK
        ObjectId freelancer FK
        string title
        string description
        string category
        number price
        boolean active
        datetime createdAt
        datetime updatedAt
    }

    Booking {
        ObjectId _id PK
        ObjectId gig FK
        string gigTitle
        ObjectId client FK
        ObjectId freelancer FK
        number amount
        string status
        array statusHistory
        datetime createdAt
        datetime updatedAt
    }

    Transaction {
        ObjectId _id PK
        ObjectId booking FK, UK
        ObjectId client FK
        ObjectId freelancer FK
        number amount
        string status
        datetime createdAt
    }
```

`User.role` is `client`, `freelancer` or `admin`. Email is unique, and
`passwordHash` is excluded from ordinary queries. `Transaction.booking` is
unique so a booking cannot have multiple transaction records with that reference.
The API creates at most one transaction per booking, when the freelancer completes accepted work.

Gig prices and booking amounts use JavaScript/Mongoose numbers. The API gig
validator accepts prices of at least `0.01`, with up to two decimal places and
within the supported safe range. The UI formats amounts in ZAR. A booking stores
the price at booking time; later gig edits do not change historical amounts.

Removing a gig does not delete its bookings or transactions. A historical
booking can therefore retain a reference to a gig that is no longer available.
New records keep the listing title and price so both participants can still identify the booking after a listing is removed.

### Booking and Transaction Consistency

The request pipeline validates an active gig and stores its title, price, and owner with a `requested` booking. A partially indexed, per-client request key prevents duplicate bookings. Requests can be accepted, declined, or withdrawn by the roles in the [booking lifecycle](../../README.md#marketplace-workflow).

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant F as Freelancer
    participant A as Express API
    participant D as MongoDB replica set

    C->>A: POST /api/bookings with gig ID and request key
    A->>D: Snapshot gig and create requested booking
    A-->>C: 201 with booking
    F->>A: PATCH status to accepted
    A->>D: Verify ownership and update requested booking
    A-->>F: Accepted booking
    F->>A: PATCH status to completed
    A->>D: Complete accepted booking and insert simulated payment
    alt Committed
        A-->>F: Completed booking and payment
        C->>A: Read booking history
        A-->>C: Completed booking with activity
    else Write failed
        A-->>F: Error while booking remains accepted
    end
```

The API inserts the simulated payment in the same MongoDB transaction as the completion update. The unique transaction index and terminal status prevent duplicate income when completion is repeated.

### Derived Freelancer Income

Income is calculated from `Transaction`, not stored in a separate income
collection. `GET /api/income/me` matches the authenticated freelancer and
`status: confirmed`, sums `amount`, and returns `totalIncome` and
`transactionCount`. The returned total is rounded to two decimal places; no
matching transactions produce a total and count of zero.

The API records new income when work is completed. It preserves the amount and date of previously confirmed transactions. The income report represents simulated marketplace activity.

## Frontend and Backend Security Responsibilities

| Frontend responsibility | Backend responsibility |
|---|---|
| Display routes and actions appropriate to the current role. | Independently verify JWTs and enforce roles on protected endpoints. |
| Validate forms for immediate feedback. | Validate every API request, including requests made outside React. |
| Store the JWT in tab-scoped `sessionStorage`, restore through `/api/auth/me` and call `/api/auth/logout` on sign-out. | Verify JWT signature, expiry and session version, and revoke tokens on sign-out. |
| Send only a gig ID when booking. | Derive client, freelancer and amount from trusted server-side sources. |
| Send one `Idempotency-Key` per booking attempt and display safe errors. | Apply rate limits, ownership filters, replay protection and atomic booking/transaction writes. |
| Render application text through JSX; Nginx sends basic security headers (no document CSP yet). | Sanitise selected input fields and apply Helmet/CSP to API responses. |

React `ProtectedRoute` controls navigation; it is not an authorisation boundary.
The protected pages are `/bookings` for clients, `/freelancer/gigs` and
`/freelancer/dashboard` for freelancers, and `/admin` for administrators.
`/gigs` is public, while `/login` and `/register` use guest-route handling.

Session restoration does not trust a role saved in browser storage. It calls
`/api/auth/me` and keeps protected content hidden while restoring or during an
API outage. A `401` clears the saved session. Logout asks the API to revoke the
account's tokens, then clears browser session state even if that request fails.
JWT expiry defaults to one hour and is configurable through `JWT_EXPIRES_IN`.

The API transport restricts requests to `VITE_API_URL`, omits cookies, rejects
redirects and applies a 15-second timeout. API error messages are bounded, and
server failures are shown as generic availability messages.

## Credentials and Controlled Responses

Passwords are hashed with bcrypt before database storage. The work factor is
configured through `BCRYPT_SALT_ROUNDS`, with a default of 12 and a minimum
accepted configuration of 10. Login explicitly selects the hash for comparison;
ordinary account responses exclude it.

JWT application claims contain the user's ID, role and session version, with
library-generated timing claims. The signing secret stays on the backend. Login intentionally
returns the token to its authenticated caller; account and administrator
responses do not return passwords, password hashes or configuration secrets.

Unknown routes that reach the final route handler receive controlled `404`
JSON. Invalid input, unauthorised requests, duplicate registration, oversized
bodies and rate limits receive controlled client errors. Forwarded unexpected
failures return a generic `500` response; diagnostic details remain server-side.

## Verification

| Verification layer | Location | Purpose |
|---|---|---|
| Backend unit tests | `api/test/` | Validation, JWT and session revocation, replay protection, tax and income, logging and container checks (`node:test`). |
| Frontend tests | `client/src/test/` | Rendering, interaction, sign-out, booking keys and the finance dashboard (Vitest, Testing Library, jsdom). |
| Functional API suite | `postman/postman_collection.json` | Marketplace, financial, role, ownership and error scenarios through the Postman CLI. |
| Security suite | `postman/part3_security_collection.json` | Forged, expired and revoked tokens, isolation, idempotency misuse, safe errors and rate limits. |
| Browser tests | `e2e/` | Playwright journeys against the real frontend and HTTPS API. |
| Pipeline | `.github/workflows/ci.yml` | Runs tests, dependency audits and integration checks. SonarCloud can be enabled for `main`. |

Frontend unit tests mock API responses; the API, security and browser suites
exercise the real API and MongoDB. Evidence is indexed in
[`evidence/part3/README.md`](../../evidence/part3/README.md), and the threats
these checks cover are mapped in the
[threat-to-control review](../security/threat-control-review.md).
