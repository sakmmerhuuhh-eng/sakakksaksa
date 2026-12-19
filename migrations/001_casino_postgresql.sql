-- Owerpass Casino migration (PostgreSQL)
ALTER TABLE users ADD COLUMN IF NOT EXISTS balance_cents BIGINT;
UPDATE users SET balance_cents = ROUND(COALESCE(balance, 0) * 100)::BIGINT WHERE balance_cents IS NULL;
ALTER TABLE users ALTER COLUMN balance_cents SET DEFAULT 0;
ALTER TABLE users ALTER COLUMN balance_cents SET NOT NULL;

CREATE TABLE IF NOT EXISTS casino_bets (
  id SERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL,
  game VARCHAR(24) NOT NULL,
  bet BIGINT NOT NULL,
  multiplier INTEGER NOT NULL,
  payout BIGINT NOT NULL,
  seed VARCHAR(128) NOT NULL,
  seed_hash VARCHAR(64) NOT NULL,
  client_seed VARCHAR(64) NOT NULL DEFAULT '',
  nonce BIGINT NOT NULL DEFAULT 0,
  callback_id VARCHAR(64) NOT NULL UNIQUE,
  details TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMP NULL
);
CREATE INDEX IF NOT EXISTS ix_casino_bets_user_id ON casino_bets(user_id);
CREATE INDEX IF NOT EXISTS ix_casino_bets_seed_hash ON casino_bets(seed_hash);
CREATE INDEX IF NOT EXISTS ix_casino_bets_created_at ON casino_bets(created_at);

CREATE TABLE IF NOT EXISTS casino_balance_logs (
  id SERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL,
  admin_id BIGINT NOT NULL,
  delta BIGINT NOT NULL,
  balance_after BIGINT NOT NULL,
  reason VARCHAR(250) NOT NULL DEFAULT '',
  created_at TIMESTAMP NULL
);
CREATE INDEX IF NOT EXISTS ix_casino_balance_logs_user_id ON casino_balance_logs(user_id);
