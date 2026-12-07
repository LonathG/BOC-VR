// Prisma client (Prisma 7 uses a driver adapter). SQLite for development, PostgreSQL for production.
const { PrismaClient } = require("@prisma/client");
const { databaseUrl, isSqlite } = require("./dburl");

function createAdapter() {
  const url = databaseUrl();
  if (isSqlite()) {
    const { PrismaBetterSqlite3 } = require("@prisma/adapter-better-sqlite3");
    return new PrismaBetterSqlite3({ url });
  }
  // npm i @prisma/adapter-pg   (only needed once DATABASE_URL points at PostgreSQL)
  const { PrismaPg } = require("@prisma/adapter-pg");
  return new PrismaPg({ connectionString: url });
}

const prisma = new PrismaClient({ adapter: createAdapter() });

module.exports = { prisma };
