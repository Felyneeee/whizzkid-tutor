// Applies schema.railway.sql using DATABASE_URL (env var, else .env.local).
// Usage: DATABASE_URL="mysql://user:pass@host:port/railway" npm run db:apply-schema
import { readFile } from "node:fs/promises";
import mysql from "mysql2/promise";

async function readDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envText = await readFile(new URL("../../.env.local", import.meta.url), "utf8");
  const match = envText.match(/^\s*DATABASE_URL\s*=\s*(.+?)\s*$/m);
  if (!match) throw new Error("Set DATABASE_URL or add it to .env.local.");
  return match[1].replace(/^['"]|['"]$/g, "");
}

const sql = await readFile(new URL("./schema.railway.sql", import.meta.url), "utf8");
const connection = await mysql.createConnection({
  uri: await readDatabaseUrl(),
  multipleStatements: true,
});
try {
  await connection.query(sql);
  const [rows] = await connection.query("SHOW TABLES");
  console.log(`Schema applied. ${rows.length} tables present.`);
} finally {
  await connection.end();
}
