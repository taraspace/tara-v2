-- Every model costs twice what it did. `config/routes.json` only seeds prices that are not in the table yet,
-- so the rows already here are doubled in place (a new database is empty now and takes the file's doubled prices).
UPDATE core.model_price SET
    input_usd_per_million = (input_usd_per_million::numeric * 2)::text,
    output_usd_per_million = (output_usd_per_million::numeric * 2)::text,
    request_units = LEAST(request_units * 2, 1000000),
    updated_at = now();
