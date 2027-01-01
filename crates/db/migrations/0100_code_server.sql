-- Where a project runs on the member's own server, so putting it there again updates the same site.
ALTER TABLE core.code_project ADD COLUMN server_id uuid REFERENCES core.server(id);
ALTER TABLE core.code_project ADD COLUMN server_domain text CHECK (char_length(server_domain) <= 253);
ALTER TABLE core.code_project ADD COLUMN server_url text CHECK (char_length(server_url) <= 300);
