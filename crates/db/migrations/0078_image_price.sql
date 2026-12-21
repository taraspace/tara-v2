-- Tara charges $0.15 per generated image (150 credit units; 1,000 units = $1).
UPDATE core.model_price SET request_units = 150, updated_at = now() WHERE alias = 'gemini-flash-lite-image';
