-- Roll forward the primary admin account to the password hash used by the
-- login handler and runtime seeding path.
UPDATE "app_users"
SET "display_name" = 'Jay Graceffo',
    "password_hash" = '93a087b909ce181eca4c78a4b25f7e0afc342cc13f087e749a8731a78525e3de',
    "role" = 'admin',
    "first_login_done" = true,
    "updated_at" = now()
WHERE "email" = 'jay.graceffo@icloud.com';
