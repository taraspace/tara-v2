-- Kimi K3 and Kimi K2.5 are no longer offered; Kimi K3.1 takes their place (config/routes.json adds its route). AWS
-- ends Kimi K3 on 2027-01-30. Routes are only switched off, never deleted, so old chats and usage records keep their
-- model name.
UPDATE core.model_route
   SET enabled = false
 WHERE alias IN ('kimi-k3', 'kimi-k2.5');

-- A Fellow no longer keeps a model: each run uses the current one. The column stays, with a default, only for the
-- release before this one, which still reads it; its rows leave the retired models so that release can run them too.
ALTER TABLE core.fellow ALTER COLUMN model SET DEFAULT 'nexus-auto';
UPDATE core.fellow SET model = 'nexus-auto' WHERE model IN ('kimi-k3', 'kimi-k2.5');
