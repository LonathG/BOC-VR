// Prisma 7 CLI configuration (migrations, generate). The runtime client is created in training/db.js.
require("dotenv").config({ quiet: true });
const path = require("path");
const { defineConfig } = require("prisma/config");
const { databaseUrl } = require("./training/dburl");

module.exports = defineConfig({
  schema: path.join(__dirname, "prisma", "schema.prisma"),
  migrations: { path: path.join(__dirname, "prisma", "migrations") },
  datasource: { url: databaseUrl() },
});
