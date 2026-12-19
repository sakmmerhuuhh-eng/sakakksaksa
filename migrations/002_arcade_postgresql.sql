-- Справочно: то же самое автоматически делает init_db(). Запускайте только если нужно вручную.
ALTER TABLE users ADD COLUMN IF NOT EXISTS play_cents BIGINT DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS play_init BOOLEAN DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS play_bonus_at TIMESTAMP NULL;
CREATE TABLE IF NOT EXISTS arcade_rounds (
  id SERIAL PRIMARY KEY, user_id BIGINT NOT NULL, game VARCHAR(16) NOT NULL, state VARCHAR(10) DEFAULT 'active',
  bet BIGINT NOT NULL, payout BIGINT DEFAULT 0, multiplier INTEGER DEFAULT 0, data TEXT DEFAULT '{}',
  seed VARCHAR(128) NOT NULL, seed_hash VARCHAR(64) NOT NULL, client_seed VARCHAR(64) DEFAULT '', nonce BIGINT DEFAULT 0,
  request_id VARCHAR(64) UNIQUE NOT NULL, created_at TIMESTAMP, finished_at TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_arcade_user ON arcade_rounds(user_id);
CREATE INDEX IF NOT EXISTS ix_arcade_state ON arcade_rounds(state);
