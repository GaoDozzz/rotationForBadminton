SET ROLE zzjl_owner;
CREATE TABLE "team_relays" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL REFERENCES "users"("id"),
  "create_key" VARCHAR(64) NOT NULL,
  "scorer_key" VARCHAR(64),
  "name" VARCHAR(40) NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "actions" JSONB NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "team_relays_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "team_relays_actions_array" CHECK (jsonb_typeof("actions") = 'array')
);
CREATE UNIQUE INDEX "team_relays_owner_id_create_key_key" ON "team_relays"("owner_id", "create_key");
CREATE INDEX "team_relays_owner_id_updated_at_idx" ON "team_relays"("owner_id", "updated_at" DESC);
GRANT SELECT, INSERT, UPDATE ON "team_relays" TO zzjl_app;
GRANT SELECT ON "team_relays" TO zzjl_readonly;
RESET ROLE;
