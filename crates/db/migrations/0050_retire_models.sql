-- Four models are no longer offered. Routes are only switched off, never deleted, so old chats and usage
-- records keep their model name, and the code before this migration still works with the rows.
UPDATE core.model_route
   SET enabled = false
 WHERE alias IN ('glm-5', 'glm-4.7-flash', 'nova-2-lite', 'nemotron-3.5-lightning-30b');
