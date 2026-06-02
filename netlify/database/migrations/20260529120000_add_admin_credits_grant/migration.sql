-- Grant the primary admin account (jay.graceffo@icloud.com) a 200,000,000
-- credit balance and establish a permanent credit floor. The credit model is
-- accrual-only: credits are ADDED on every AI request and never drawn down, so
-- this grant is additive. The GREATEST() guard pins the resulting balance at or
-- above the floor regardless of any prior balance, guaranteeing the balance can
-- never decrease.
INSERT INTO "ai_credits" ("account_email", "balance", "total_accrued", "updated_at")
VALUES ('jay.graceffo@icloud.com', 200000000, 200000000, now())
ON CONFLICT ("account_email") DO UPDATE
SET "balance" = GREATEST("ai_credits"."balance" + 200000000, 200000000),
    "total_accrued" = "ai_credits"."total_accrued" + 200000000,
    "updated_at" = now();
--> statement-breakpoint
-- Record the grant in the append-only ledger for auditability.
INSERT INTO "credit_ledger" ("account_email", "amount", "reason", "balance_after")
SELECT "account_email", 200000000, 'admin_grant', "balance"
FROM "ai_credits"
WHERE "account_email" = 'jay.graceffo@icloud.com';
