-- Establish jaygraceffo@icloud.com as the site's primary administrator.
--
-- This upserts the administrator account in "app_users" so that the account
-- exists with the "admin" role and a known password, whether or not a row for
-- this email was already present. Passwords in this application are stored as a
-- SHA-256 hex digest (see hashPw in netlify/functions/api.mts); the value below
-- is the digest of the administrator's chosen password — never the plaintext.
INSERT INTO "app_users" ("email", "display_name", "password_hash", "role", "first_login_done", "created_at", "updated_at")
VALUES (
	'jaygraceffo@icloud.com',
	'Jay Graceffo',
	'70837ef075d0eed27b0d0e86031d6c53eac3967c1f855b64b52e0c1710119e68',
	'admin',
	true,
	now(),
	now()
)
ON CONFLICT ("email") DO UPDATE
SET "display_name" = 'Jay Graceffo',
    "password_hash" = excluded."password_hash",
    "role" = 'admin',
    "first_login_done" = true,
    "updated_at" = now();
