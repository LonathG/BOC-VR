// Resolves DATABASE_URL (PostgreSQL). Relative SQLite file: paths (legacy) are resolved against BOC_Backend so the CLI and the
// server always open the same file regardless of the working directory.
const path = require("path");

const ROOT = path.join(__dirname, "..");
function databaseUrl() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set in BOC_Backend/.env (e.g. postgresql://boc_app:<password>@localhost:5432/boc_training)");
  if (url.startsWith("file:")) {
    const p = url.slice(5);
    return "file:" + (path.isAbsolute(p) ? p : path.join(ROOT, p));
  }
  return url;
}

function isSqlite() {
  return databaseUrl().startsWith("file:");
}

module.exports = { databaseUrl, isSqlite };
