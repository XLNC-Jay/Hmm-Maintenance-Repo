import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema.js";

function getValidConnectionString() {
  const candidates = [
    process.env.NETLIFY_DATABASE_URL,
    process.env.NETLIFY_DATABASE_URL_UNPOOLED,
    process.env.DATABASE_URL,
    process.env.NETLIFY_DB_URL,
  ].filter((value): value is string => Boolean(value));

  for (const candidate of candidates) {
    try {
      const parsed = new URL(candidate);
      if (parsed.username && parsed.password) return candidate;
    } catch {}
  }

  throw new Error("Database connection is not configured correctly.");
}

const connectionString = getValidConnectionString();

export const db = drizzle(connectionString, { schema });
