-- Where a project is published: its project on the member's own Vercel, and the address anyone can open.
ALTER TABLE core.code_project ADD COLUMN vercel_project text CHECK (char_length(vercel_project) <= 100);
ALTER TABLE core.code_project ADD COLUMN site_url text CHECK (char_length(site_url) <= 300);
ALTER TABLE core.code_project ADD COLUMN site_at timestamptz;
