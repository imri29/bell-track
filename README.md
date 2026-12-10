## Bell Track

Bell Track is a Next.js App Router project for planning and logging kettlebell training. See `docs/` for
feature-specific notes.

For the assistant-assisted template workflow, see [`docs/template-import-workflow.md`](docs/template-import-workflow.md).

## Getting Started

Development tooling is wired for pnpm.

```bash
pnpm install
pnpm run dev
```

Turbopack serves the app at [http://localhost:8080](http://localhost:8080).

## Prisma & Database Notes

The project now targets PostgreSQL. Earlier revisions used SQLite, so existing environments created before the switch
need a one-time reconciliation step:

```bash
pnpm exec prisma migrate resolve --applied 20251004153013_init_postgres
```

Run that once per environment before executing `prisma migrate deploy`.

### Bootstrapping Workout Tags

Templates rely on a base catalog of tags. For a brand-new environment you can simply run the standard seed script:

```bash
pnpm run db:seed 
```

If you cannot seed the full dataset (for example, on an existing production database), upsert the tags manually. The
following SQL is idempotent:

```sql
INSERT INTO "WorkoutTag" ("id", "name", "slug", "description", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'EMOM', 'emom', 'Every minute on the minute sessions for focused pacing.', NOW(), NOW()),
  (gen_random_uuid()::text, 'AMRAP', 'amrap', 'As many rounds as possible—perfect for short, intense blocks.', NOW(), NOW()),
  (gen_random_uuid()::text, 'Main lift + accessory', 'main-lift-accessory', 'Anchor session around one lift then layer supportive work.', NOW(), NOW()),
  (gen_random_uuid()::text, 'Supersets', 'supersets', 'Pair movements back-to-back to keep the heart rate up.', NOW(), NOW()),
  (gen_random_uuid()::text, 'Complex', 'complex', 'Flow through linked movements without putting the bell down.', NOW(), NOW()),
  (gen_random_uuid()::text, 'Conditioning', 'conditioning', 'Sweat-focused sessions when you want to move fast.', NOW(), NOW())
ON CONFLICT ("slug") DO UPDATE
  SET "name" = EXCLUDED."name",
      "description" = EXCLUDED."description",
      "updatedAt" = NOW();
```

Running this in the Neon SQL editor (or via `psql`) restores the tag catalog without touching workouts.
### Bell Track MCP workout logging

The `/api/mcp` endpoint exposes `list_templates` to authenticated tokens.
The server-side `BELL_TRACK_MCP_TOKEN_ACCOUNTS` JSON map uses SHA-256 token
digests as keys. An existing string value remains read-only. To provision a
dedicated logging token, use an object value for its digest:

```json
{
  "<sha256-token-digest>": {
    "userId": "<bell-track-account-id>",
    "scopes": ["workouts:write"]
  }
}
```

Write-scoped tokens can call `log_workout` with a UUID `requestId`, a date and
time with timezone, and exercises by exact catalog name. Reuse the same UUID
when retrying the same workout. Omit unknown reps and weights. To provision
logging separately from existing read tokens, put the logging token digest
and its string account ID in `BELL_TRACK_MCP_WRITE_TOKEN_ACCOUNTS` instead.
Keep the raw
token in the client environment and refresh the deployment after changing
the server secret.
