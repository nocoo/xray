-- Unify watchlist, channel, query, and admin tokens onto orthogonal scopes + resource_scope.
ALTER TABLE push_tokens ADD COLUMN token_group TEXT NOT NULL DEFAULT 'watchlist'
  CHECK (token_group IN ('query', 'watchlist', 'channel', 'admin'));

ALTER TABLE push_tokens ADD COLUMN resource_scope TEXT
  CHECK (resource_scope IS NULL OR json_valid(resource_scope));

UPDATE push_tokens
SET
  token_group = CASE
    WHEN query_access IS NOT NULL THEN 'query'
    WHEN channel_id IS NOT NULL THEN 'channel'
    ELSE 'watchlist'
  END,
  resource_scope = CASE
    WHEN query_access IS NOT NULL AND json_extract(query_access, '$.mode') = 'all'
      THEN '{"watchlists":"all","channels":"all"}'
    WHEN query_access IS NOT NULL
      THEN json_object(
        'watchlists', COALESCE(json_extract(query_access, '$.watchlistIds'), json('[]')),
        'channels', COALESCE(json_extract(query_access, '$.channelIds'), json('[]'))
      )
    WHEN channel_id IS NOT NULL
      THEN json_object('watchlists', json('[]'), 'channels', json_array(channel_id))
    ELSE '{"watchlists":"all","channels":[]}'
  END,
  channel_id = NULL,
  query_access = NULL
WHERE resource_scope IS NULL;
