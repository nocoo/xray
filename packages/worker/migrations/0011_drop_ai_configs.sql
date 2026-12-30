-- Migrate non-whitespace user prompts verbatim into settings before dropping ai_configs.
INSERT OR IGNORE INTO settings (user_id, key, value, updated_at_ms)
SELECT user_id, 'ai.translationPrompt', translation_prompt, updated_at_ms
FROM ai_configs
WHERE translation_prompt IS NOT NULL
  AND trim(replace(replace(replace(translation_prompt, char(9), ' '), char(10), ' '), char(13), ' ')) <> '';

INSERT OR IGNORE INTO settings (user_id, key, value, updated_at_ms)
SELECT user_id, 'ai.summaryPrompt', summary_prompt, updated_at_ms
FROM ai_configs
WHERE summary_prompt IS NOT NULL
  AND trim(replace(replace(replace(summary_prompt, char(9), ' '), char(10), ' '), char(13), ' ')) <> '';

DROP TABLE IF EXISTS ai_configs;
