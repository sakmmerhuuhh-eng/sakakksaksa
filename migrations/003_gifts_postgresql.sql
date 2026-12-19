CREATE TABLE IF NOT EXISTS user_gifts (
  id SERIAL PRIMARY KEY, user_id BIGINT NOT NULL, gift_key VARCHAR(24) NOT NULL,
  price BIGINT NOT NULL, state VARCHAR(8) NOT NULL DEFAULT 'owned', num INTEGER NOT NULL DEFAULT 0, created_at TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_user_gifts_user ON user_gifts(user_id);
CREATE INDEX IF NOT EXISTS ix_user_gifts_state ON user_gifts(state);
