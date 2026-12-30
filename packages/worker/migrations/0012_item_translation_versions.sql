ALTER TABLE items ADD COLUMN content_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE items ADD COLUMN translation_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items ADD COLUMN last_translation_mutation_id TEXT;
