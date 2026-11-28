-- 关系存球局内编号，既不暴露账号，也不会因导入重建数据库 UUID 失效。
-- 使用追加字段迁移，不改写旧比赛及比分。由迁移账号执行，运行账号不需要 DDL 权限。
ALTER TABLE "events" ADD COLUMN "fixed_pairs" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "events" ADD CONSTRAINT "events_fixed_pairs_array" CHECK (jsonb_typeof("fixed_pairs") = 'array');
