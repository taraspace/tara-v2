-- The Interpreter's route uses the model's real name, not a custom alias.
DELETE FROM core.model_route
WHERE alias = 'gemini-2.5-flash'
  AND EXISTS (SELECT 1 FROM core.model_route WHERE alias = 'gemini-interpreter');
UPDATE core.model_route SET alias = 'gemini-2.5-flash' WHERE alias = 'gemini-interpreter';
DELETE FROM core.model_price
WHERE alias = 'gemini-2.5-flash'
  AND EXISTS (SELECT 1 FROM core.model_price WHERE alias = 'gemini-interpreter');
UPDATE core.model_price SET alias = 'gemini-2.5-flash' WHERE alias = 'gemini-interpreter';
