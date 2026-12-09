# Intranet auth: replace Authentik with an in-house service

Branch: `feat/intranet`. Applies to `apps/patrimonio`, `apps/chamados`, `apps/wiki`, `deploy/`.

## 1. Intent

Authentik is too complex for what the intranet uses from it: login, a groups claim, admin-created accounts with sector and role, and admin-forced password reset. Today that costs two containers, its own database, a 500-line blueprint and business rules written as Python strings inside YAML (sector enrollment, `reset_password` flag, admin reset hook), plus about 800 lines of OIDC/JWKS/session code duplicated across the three apps.

The replacement is a small `auth` service, written in the same stack as the apps, whose rules can be understood by reading TypeScript. It also introduces a shared top bar with an app switcher, so the three apps feel like one product (Atlassian / Google style).

Success: fewer moving parts, the permission rules live in one tested file, and an admin manages people and sectors without touching code or a third-party console.

## 2. Goals

- Local accounts (the hospital has no Active Directory). Only an admin creates accounts.
- One session for all apps, ended by logout in any app, after 1 hour without activity, or 10 hours after login, whichever comes first. Same rule for everyone, no per-user setting. Renewal is invisible to the user: no warnings, no re-auth dialogs.
- Deactivating a user or resetting their password ends their sessions immediately.
- Admin-set passwords are temporary: the next login forces a change, and no app opens until it happens.
- Sectors are created by the admin at runtime. Permission rules per sector are fixed in code.
- A person can get extra read or edit access to wiki spaces beyond their sector.
- Same top bar in every app: app switcher (only apps the person can open), user menu (name, change password, logout).
- `/` becomes a launcher page with the same apps as cards.

## 3. Non-goals

- Email, self-service password recovery, MFA, external/social login, LDAP.
- Per-person access to apps outside the sector rules (e.g. someone in financeiro opening patrimonio). Planned for later; the design should not block it.
- Wiki page sharing by link. Separate project, designed after this one, on top of this auth.
- TLS. The intranet stays on plain HTTP on the internal network, as today.

## 4. Anti-goals

- A permission editor screen (sector x app x action checkboxes). That is Authentik's complexity coming back.
- Business rules outside TypeScript code with tests.
- Each app re-implementing session handling.

## 5. Constraints

- All apps are served by one nginx on port 80, same origin, path prefixes `/patrimonio/`, `/chamados/`, `/wiki/`. Only nginx is published by Compose.
- Shared Postgres 16, one database per app, created by `deploy/postgres/init.sh` on first volume init.
- Apps keep checking the same group names they check today (`patrimonio`, `chamados`, `chamados-atender`, `wiki`, `wiki-{key}`, `wiki-{key}-editar`, `wiki-geral-editar`). This keeps per-app access logic (`hasGroup`, `apps/wiki/src/server/access.ts`) unchanged.
- Stack: Bun, TypeScript, React + Vite for UI, like the other apps.
- Two kinds of workstations: 8-hour shifts with a 1-hour break, usually one person per computer; and 6-hour shifts where at least four people use the same computer across the day.

## 6. Approaches considered

1. **`auth` service + nginx `auth_request`** (chosen). nginx asks `auth` on every request to an app prefix; if the session is valid it forwards identity headers to the app. Apps hold no session code. Cost: one short Postgres query per request.
2. **Shared library imported by each app.** No extra hop, but every app needs access to the auth database and session handling is spread across three apps again.
3. **Signed stateless cookie** (today's sealed cookie without OIDC). Lightest, but a deactivated user keeps access until the cookie expires (up to 10 h), and idle expiry would need the cookie re-issued on every request. Rejected: conflicts with immediate deactivation.

Session lifetime was discussed separately. Options weighed: fixed 6 h (8-hour workers re-login mid-day), a refresh token (unnecessary with server-side sessions, where renewing is just moving `expires_at`), per-user shift setting (rejected: no configuration wanted), and an in-page re-auth prompt (rejected: renewal must be invisible). Chosen: 1 h idle timeout with a 10 h absolute cap.

For the top bar: a single web component served by `auth` (chosen) versus a shared React package rebuilt into each app. The component changes in one place without rebuilding apps, and its shadow DOM keeps its CSS isolated from each app's CSS.

## 7. Design

### 7.1 Service

- New app `apps/auth`, Bun HTTP server on port `8790`, container `auth` in `deploy/compose.yml`.
- Serves under prefix `/auth/` (UI and API), plus the launcher at `/`.
- Database `auth` in the shared Postgres, created by `init.sh` with `AUTH_DB_PASSWORD`. Migrations in `apps/auth/src/db/migrations/`, same pattern as the other apps.
- UI: React + Vite (login, change password, launcher, Administração). *Builder's call: same stack as the other apps so one person maintains all of it.*

### 7.2 Data

```
setores
  key         text primary key   -- immutable, ^[a-z][a-z0-9-]{1,30}$, not 'geral' or 'home'
  name        text not null
  created_at  timestamptz

users
  id                    uuid primary key
  login                 text unique not null      -- lowercase, used to sign in
  name                  text not null
  setor_key             text not null references setores(key)
  papel                 text not null check (papel in ('leitor','editor'))
  is_admin              boolean not null default false
  active                boolean not null default true
  password_hash         text not null             -- Bun.password, argon2id
  must_change_password  boolean not null default true
  failed_logins         int not null default 0
  locked_until          timestamptz
  created_at, updated_at

sessions
  token_hash  text primary key   -- sha256 of the cookie value
  user_id     uuid references users(id) on delete cascade
  created_at    timestamptz
  last_seen_at  timestamptz      -- last authenticated request
```

A session is valid while `now < created_at + 10 h` and `now < last_seen_at + 1 h`.

Seed: setores `almoxarifado`, `financeiro`, `ti`. `ti` cannot be deleted or have its key changed.

A sector can be renamed (name only). A sector can be deleted only when no user belongs to it.

### 7.3 Group derivation

One pure function, `groupsFor(user, allSetorKeys): string[]`, in `apps/auth/src/groups.ts`, with tests covering the table below. This is the single place where permission rules live.

| Condition | Groups added |
| --- | --- |
| any user | `wiki`, `wiki-{setor}`, `chamados` |
| papel `editor` | `wiki-{setor}-editar` |
| setor `ti` | `patrimonio`, `chamados-atender`, `wiki-{k}` for every sector key `k` |
| setor `ti` and papel `editor` | `wiki-geral-editar` |
| `is_admin` | `intranet-admin` |

This reproduces today's parent-group table in `docs/intranet.md` for the three seeded sectors, and extends it automatically to new sectors. A new sector `enfermagem` gives its members `wiki-enfermagem` and, for editors, `wiki-enfermagem-editar`. A wiki space created with key `enfermagem` is therefore readable by that sector with no further setup.

`is_admin` only grants Administração. It does not imply any app access. Wiki root stays `wiki-geral-editar` (TI editors), unchanged.

### 7.4 Extra wiki space access

Extra access is per person and per wiki space, read or edit. It lives in the **wiki**, not in `auth`:

- New wiki table `kb_space_members (space_id, user_id, can_edit, primary key (space_id, user_id))`.
- `canRead(groups, key)` becomes "group rule OR member of the space". `canEdit` becomes "group rule OR member with `can_edit`". Read is implied by edit. Implementation: each membership adds `wiki-{key}` (and `wiki-{key}-editar` when `can_edit`) to the actor's groups on each request, so `access.ts` stays unchanged.
- Home takes no members: editing Home is root-only, and Home is already readable by everyone.
- Managed by wiki root in the existing spaces admin screen: each space gets a "Membros" list with add (person picker), toggle edit, remove.
- The person picker reads the user directory from `auth` (7.8).

*Call (changes what was said in conversation, where this was described as a section on the user screen in Administração): the wiki owns spaces and will own page sharing next, so membership of a wiki resource belongs to the wiki. `auth` stays limited to identity and app-level access.*

### 7.5 Session and login

- Cookie `intranet_session`: 32 random bytes, base64url. `HttpOnly`, `SameSite=Lax`, `Path=/`, no `Secure` (HTTP). Max-Age 10 h. The cookie is never re-issued; idle expiry is enforced on the server only.
- Stored only as `sha256` in `sessions`.
- Lifetime: 1 h idle timeout, 10 h absolute cap from login. Every request that passes `/auth/api/check` counts as activity and moves `last_seen_at`. To avoid a write per request, `last_seen_at` is updated only when it is more than 60 s old.
- An expired session (idle or cap) behaves like no session: the next request gets the login redirect (7.6). Someone on an 8-hour shift whose break runs past 1 hour logs in again when they return; that is accepted.
- No app may poll the API in the background, because that would count as activity and defeat the idle timeout. None does today. If one ever needs to, its polling route must skip the `last_seen_at` update.
- `POST /auth/api/entrar { login, senha, next }`:
  - unknown login, inactive user, wrong password, or `locked_until > now` all answer the same 401 `{ error: "credenciais-invalidas" }`. Locked users get `{ error: "bloqueado" }` so the screen can say "try again in 15 minutes".
  - wrong password increments `failed_logins`; at 5, sets `locked_until = now + 15 min` and resets the counter.
  - success resets the counter, creates the session, sets the cookie. If `must_change_password`, responds with `{ next: "/auth/trocar-senha?next=..." }`; otherwise `{ next }`.
- `next` is accepted only if it is a same-origin path starting with `/` and not `//`.
- `POST /auth/api/trocar-senha { atual, nova }`: requires a session (even one with `must_change_password`). Minimum 8 characters, must differ from the current one. Clears `must_change_password`, deletes the user's other sessions.
- `POST /auth/api/sair`: deletes the session row, expires the cookie, 302 to `/auth/entrar`.
- Expired session rows are deleted lazily on check and by a cleanup on startup.

### 7.6 nginx and identity headers

`GET /auth/api/check` (internal only) reads the cookie and answers:

- 200 with headers `X-User-Id`, `X-User-Login`, `X-User-Name` (percent-encoded UTF-8), `X-User-Groups` (comma-separated) when the session exists, is within both limits of 7.5, the user is active and `must_change_password` is false. A 200 also records activity (7.5).
- 401 otherwise.

nginx for each app prefix:

- `auth_request /_auth;` where `location = /_auth` is `internal`, proxies to `auth:8790/auth/api/check`, passes the cookie, drops the body.
- `auth_request_set` captures the four headers and `proxy_set_header` forwards them to the app. Client-sent `X-User-*` headers are always overwritten.
- On 401: requests whose path contains `/api/` get 401 (the SPA redirects); any other request gets 302 to `/auth/entrar?next=$request_uri`.
- `/auth/` is not behind `auth_request`. `/auth/api/check` and `/auth/api/interno/` are not reachable from outside (`location` returns 404).
- `location = /` proxies to `auth` (launcher).

Trust boundary: apps trust `X-User-*` because only nginx and the other containers on the Compose network can reach them.

### 7.7 Changes in the apps

In patrimonio, chamados and wiki:

- Delete OIDC routes (`/api/auth/login`, `/api/auth/callback`, `/api/auth/logout`), PKCE/state cookies, JWKS verification, sealed session cookies and all `AUTHENTIK_*` / `*_OIDC_SECRET` env.
- Add one helper `actorFromHeaders(req): { id, login, name, groups } | null` per app and replace session lookups with it. `session.sub` becomes `actor.id` (users.id). `email` is gone; where an app shows or stores email, use `login`.
- Frontend: on 401, redirect to `/auth/entrar?next=<current path>`. Remove each app's own logout button and user display; the top bar owns them.
- Mount the top bar (7.9) at the top of each app's layout.
- Health checks in Compose stop hitting `/api/auth/login`; each app gets an unauthenticated `GET {prefix}/api/health` returning 200. The healthcheck calls it on `127.0.0.1` inside the container; through nginx it sits behind `auth_request` like any other path.
- Chamados shows `ticket.author` raw today, which would become a UUID. Tickets and comments gain an `author_name` column written from `X-User-Name` at creation, and the UI shows it. `assignee` stays free text, as today.
- The chamados -> patrimonio equipment lookup keeps its current bearer token signed with `SESSION_SECRET`. It calls `patrimonio:8787` directly and does not pass through nginx. `SESSION_SECRET` stays in `.env` for this only.

### 7.8 Endpoints

| Route | Who | Purpose |
| --- | --- | --- |
| `GET /` | session | launcher: app cards from `/auth/api/eu` |
| `GET /auth/entrar` | public | login page |
| `GET /auth/trocar-senha` | session | change password page (forced or voluntary) |
| `POST /auth/api/entrar` | public | 7.5 |
| `POST /auth/api/trocar-senha` | session | 7.5 |
| `POST /auth/api/sair` | session | 7.5 |
| `GET /auth/api/eu` | session | `{ id, login, name, admin, apps: [{ key, name, url }] }` |
| `GET /auth/api/check` | nginx only | 7.6 |
| `GET /auth/api/interno/diretorio` | Compose network only | `[{ id, login, name, active }]` for pickers in other apps |
| `GET/POST/PATCH /auth/api/admin/usuarios[...]` | `is_admin` | list, create, edit name/setor/papel/admin, activate/deactivate, reset password |
| `GET/POST/PATCH/DELETE /auth/api/admin/setores[...]` | `is_admin` | list, create, rename, delete when empty |

`apps` in `/auth/api/eu`: Patrimônio if `patrimonio`, Chamados if `chamados`, Wiki if `wiki`, Administração if `intranet-admin`. The app list and icons live in one constant in `auth`.

Admin actions:

- Create user: login, name, setor, papel, admin flag, initial password. Initial password sets `must_change_password = true`.
- Reset password: admin types the new temporary password. Sets `must_change_password = true` and deletes the user's sessions.
- Deactivate: sets `active = false`, deletes sessions. Users are never deleted, because app rows reference their id.
- An admin cannot deactivate themselves or remove their own admin flag. Since every admin action comes from an active admin, this alone guarantees at least one active admin.

### 7.9 Top bar

- `GET /auth/barra.js` defines `<intranet-barra app="patrimonio" menu>`. Apps load it with a plain `<script type="module" src="/auth/barra.js">` in `index.html`.
- Shadow DOM, fixed height 48 px, same look in every app.
- Left: optional sidebar toggle (only when the `menu` attribute is present; dispatches `intranet-barra:menu` on `window`, the app opens/closes its own sidebar), the apps button (grid icon), then the current app icon and name.
- Apps button opens a dropdown with the apps from `/auth/api/eu`, current one highlighted.
- Right: initials avatar; dropdown with name, login, "Trocar senha" (link to `/auth/trocar-senha?next=<current>`), "Sair" (POST `/auth/api/sair`).
- Reference: Jira's top-left (sidebar toggle, apps grid, product name).

```
[≡] [⊞] [icon] Patrimônio                              [GP v]

[⊞] opens:                       [GP v] opens:
  Patrimônio                       Gustavo Passos (gustavo)
  Chamados                         Trocar senha
  Wiki                             Sair
  Administração (admin only)
```

### 7.10 Deploy

- `deploy/compose.yml`: remove `authentik`, `authentik-worker`; add `auth` (build `apps/auth`, `DATABASE_URL`, healthcheck on an internal health route). Apps drop `AUTHENTIK_*` env and depend on `auth` healthy.
- `deploy/nginx/intranet.conf`: 7.6; remove `/authentik/`.
- `deploy/postgres/init.sh`: database `auth` instead of `authentik`.
- `deploy/setup.sh`: asks `INTRANET_IP` and the first admin password (login `admin`, setor `ti`, papel `editor`, `is_admin`). Generates `AUTH_DB_PASSWORD`. Stops generating `AUTHENTIK_*` and `*_OIDC_SECRET`. The first admin is created by the `auth` service on startup when `users` is empty, from `AUTH_ADMIN_PASSWORD`, with `must_change_password = false`.
- Delete `deploy/authentik/` and update `docs/intranet.md` (accounts, groups table, logout).
- Update `deploy/compose.test.sh` and `setup.test.sh` for the new services and keys.

### 7.11 Tests

- `groupsFor`: the table in 7.3, including a new sector and TI reading it.
- Login: lockout after 5 failures, same error for unknown/inactive/wrong, `next` validation, forced change.
- Sessions: idle expiry at 1 h, absolute expiry at 10 h even with continuous activity, activity within the hour keeps the session, `last_seen_at` throttled to 60 s, deactivation and reset delete sessions, check returns 401 with `must_change_password`.
- Admin invariants: at least one active admin, cannot self-deactivate.
- Wiki: `canRead`/`canEdit` with membership.
- Compose test: no Authentik service, `auth` present, nginx config has `auth_request` on the three prefixes.

## 8. Calls made without explicit confirmation

- One sector per person (extra access comes from wiki space membership).
- `is_admin` is separate from sector and does not grant app access.
- Lockout: 5 failures, 15 minutes, per login.
- Extra space access is managed in the wiki spaces admin, not in Administração (7.4).
- No migration of Authentik users or of `sub` values already stored in app rows: `feat/intranet` is not in production yet, so existing data is development data.
- Minimum password length 8, no other rules.
- Chamados stores the author's name on tickets and comments (7.7).

## 9. Left to the builder

- Visual design of login, launcher and Administração, within the look of the existing apps.
- Exact nginx directives and the API-vs-page detection, as long as the behavior in 7.6 holds.
- Whether the `auth` UI is one Vite app with routes or separate entries.
- Icon set for the app switcher.
- Order of the work, as long as the intranet still boots at each step.
