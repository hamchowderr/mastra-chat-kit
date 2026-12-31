# Run the kit on Postgres

The kit saves to **libSQL** by default: a local file, with no server and no Docker. Set
`DATABASE_URL` and it saves to **Postgres** instead: Supabase, Neon, RDS or your own. No
code changes.

```bash
# packages/server/.env
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
```

`TURSO_DATABASE_URL` is not read while `DATABASE_URL` is set. Remove `DATABASE_URL` to go
back to libSQL. The two are separate databases: switching copies nothing from one to the
other.

## What is saved where

| | With `DATABASE_URL` |
|---|---|
| Conversations, messages, memory, schedules | Postgres |
| Knowledge pages, notes, links, which agent read what | Postgres |
| Search by meaning (messages and pages) | Postgres, with `pgvector` |
| Measurements and traces in Studio | DuckDB, a file on the server's disk, as with libSQL |

At its first start the server makes the schema `chat_kit` with every table in it, and turns
on the `vector` extension if the database doesn't have it on yet. The database user needs the
right to do both; on Supabase `postgres` has it.

### Why not the `public` schema

Supabase serves the `public` schema over the web to anyone with the project's public key,
unless each table has row level security. The kit's tables have none, so they stay in a
schema that is not served. Don't add `chat_kit` to **Exposed schemas** in Supabase's Data API
settings.

## A local database

Any Postgres with `pgvector` works.

**Supabase, with Docker.** This repo ships no Supabase project, so make one first:

```bash
cd packages/server
npx supabase init     # writes supabase/, which git ignores
npx supabase start    # Postgres on port 54322
```

**Supabase, without Docker (Linux).** The Supabase CLI can run its services as normal
programs. This is experimental; checked with CLI 3.8.0.

```bash
export SUPABASE_EXPERIMENTAL_STACK_ENABLED=1
npx supabase init
npx supabase start --runtime native    # prints DB_URL: use it as DATABASE_URL
npx supabase stack destroy --yes       # stops it and deletes its data
```

As root (in a container) Postgres refuses to run, so give it a user of its own first:

```bash
useradd --system --user-group supabase-postgres
export SUPABASE_NATIVE_POSTGRES_USER=supabase-postgres
```

**Plain Postgres, with Docker.**

```bash
docker run -d --name chat-kit-pg -p 5432:5432 -e POSTGRES_PASSWORD=postgres pgvector/pgvector:pg17
# DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/postgres
```

## A hosted database

Copy the connection string from your provider and set it as `DATABASE_URL` where the server
runs. On Supabase it is under **Connect**:

- **Direct connection** when the server can reach IPv6.
- **Session pooler** (port 5432) when it only has IPv4.
- Not the **transaction pooler** (port 6543): vector search sets an option on its connection
  that has to last, and that pooler hands the connection to somebody else between queries.

Add `?uselibpqcompat=true&sslmode=require` to the end so the connection is encrypted. To also
check the server's certificate, use `?sslmode=verify-full&sslrootcert=<file>` with the
certificate from your provider.

The server opens up to 12 connections (`src/mastra/lib/storage.ts`). Raise or lower the two
numbers there if your plan allows more or fewer.

Keep the volume for `/app/data` in a container: Studio's measurements are still a file.

## Docker Compose

`packages/server/docker-compose.yml` passes `DATABASE_URL` from `.env` to the server. To run
Postgres beside it, add:

```yaml
services:
  mastra:
    environment:
      - DATABASE_URL=postgresql://postgres:${POSTGRES_PASSWORD}@postgres:5432/postgres
    depends_on:
      postgres:
        condition: service_healthy

  postgres:
    image: pgvector/pgvector:pg17
    restart: unless-stopped
    environment:
      - POSTGRES_PASSWORD=${POSTGRES_PASSWORD}
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres"]
      interval: 10s
      timeout: 5s
      retries: 10
    # no published port → reachable only as `postgres` on the internal network

volumes:
  pgdata: {}
```

## Tests

The server tests run on libSQL. To run the same tests on Postgres, as CI also does, give them
a database they may write to:

```bash
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/postgres \
  pnpm --filter @mastra-chat-kit/server test
```
