-- Local cosmetic collection backed by Telegram gift sticker artwork.
ALTER TABLE user_gifts ADD COLUMN IF NOT EXISTS gift_name VARCHAR(160);
ALTER TABLE user_gifts ADD COLUMN IF NOT EXISTS sticker_file_id TEXT;
ALTER TABLE user_gifts ADD COLUMN IF NOT EXISTS sticker_animated BOOLEAN DEFAULT FALSE;
ALTER TABLE user_gifts ADD COLUMN IF NOT EXISTS rarity VARCHAR(16) DEFAULT 'common';
ALTER TABLE user_gifts ADD COLUMN IF NOT EXISTS equipped_slot INTEGER DEFAULT -1;

-- Retire legacy locally-generated/demo items that have no Telegram artwork.
UPDATE user_gifts
SET state = 'burned'
WHERE sticker_file_id IS NULL OR sticker_file_id = '';

CREATE TABLE IF NOT EXISTS gift_actions (
  id SERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL,
  request_id VARCHAR(64) NOT NULL UNIQUE,
  action VARCHAR(16) NOT NULL,
  details TEXT NOT NULL DEFAULT '{}',
  created_at TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_gift_actions_user_id ON gift_actions(user_id);
CREATE INDEX IF NOT EXISTS ix_gift_actions_request_id ON gift_actions(request_id);
