// Runs every SQL file in database/mysql/migrations in date order, one statement at a time.
// Statements that fail only because the change already exists (duplicate column/key/table,
// missing column/key to drop) are reported as skipped; any other error stops the run.
// Usage: DATABASE_URL="mysql://user:pass@host:port/railway" npm run db:migrate
import { readFile, readdir } from "node:fs/promises";
import mysql from "mysql2/promise";

const SKIPPABLE = new Set([1050, 1060, 1061, 1091]);

async function readDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envText = await readFile(new URL("../../.env.local", import.meta.url), "utf8");
  const match = envText.match(/^\s*DATABASE_URL\s*=\s*(.+?)\s*$/m);
  if (!match) throw new Error("Set DATABASE_URL or add it to .env.local.");
  return match[1].replace(/^['"]|['"]$/g, "");
}

// Split on semicolons outside quotes and comments.
function splitStatements(sql) {
  const out = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      cur += ch;
      if (ch === "\\" && quote !== "`") { cur += sql[++i] ?? ""; continue; }
      if (ch === quote) {
        if (sql[i + 1] === quote) { cur += sql[++i]; continue; }
        quote = null;
      }
      continue;
    }
    if (ch === "-" && sql[i + 1] === "-" && /\s|$/.test(sql[i + 2] ?? " ")) {
      while (i < sql.length && sql[i] !== "\n") i++;
      cur += "\n";
      continue;
    }
    if (ch === "#") { while (i < sql.length && sql[i] !== "\n") i++; cur += "\n"; continue; }
    if (ch === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") { quote = ch; cur += ch; continue; }
    if (ch === ";") { if (cur.trim()) out.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const dir = new URL("./migrations/", import.meta.url);
const sortKey = (name) => name.replace(/-/g, "");
const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort((a, b) => sortKey(a).localeCompare(sortKey(b)));

const connection = await mysql.createConnection({ uri: await readDatabaseUrl() });
let applied = 0;
let skipped = 0;
try {
  for (const file of files) {
    console.log(`\n== ${file}`);
    const statements = splitStatements(await readFile(new URL(file, dir), "utf8"));
    for (const statement of statements) {
      try {
        await connection.query(statement);
        applied++;
      } catch (error) {
        if (SKIPPABLE.has(error.errno)) {
          skipped++;
          console.log(`  skipped (already applied): ${error.sqlMessage}`);
        } else {
          console.error(`  FAILED in ${file}:\n  ${statement.slice(0, 300)}\n  ${error.message}`);
          process.exitCode = 1;
          throw error;
        }
      }
    }
  }
  console.log(`\nDone. ${applied} statements applied, ${skipped} skipped.`);
} catch {
  console.error("\nStopped on the first error above. Fix it and run again; finished statements are safe to repeat.");
} finally {
  await connection.end();
}
