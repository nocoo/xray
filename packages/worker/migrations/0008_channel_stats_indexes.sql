CREATE INDEX IF NOT EXISTS channel_articles_user_channel_received_idx
  ON channel_articles(user_id, channel_id, created_at_ms DESC);

CREATE INDEX IF NOT EXISTS channel_articles_user_channel_report_idx
  ON channel_articles(user_id, channel_id, report_date DESC);

CREATE INDEX IF NOT EXISTS push_tokens_channel_user_active_idx
  ON push_tokens(channel_id, user_id)
  WHERE revoked_at_ms IS NULL;
