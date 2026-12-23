import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";

async function main() {
  const connectionString =
    process.env.DATABASE_URL_MIGRATIONS ?? process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "Set DATABASE_URL_MIGRATIONS (or DATABASE_URL) before applying SQL files.",
    );
  }

  const sql = postgres(connectionString, { prepare: false, max: 1 });
  try {
    for (const file of ["rls.sql", "advance_orders.sql"]) {
      const fullPath = path.resolve(process.cwd(), "src", "db", "sql", file);
      const body = fs.readFileSync(fullPath, "utf8");
      console.log(`Applying ${file}...`);
      await sql.unsafe(body);
      console.log(`Applied ${file}.`);
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
