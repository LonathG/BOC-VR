// Creates an administrator account directly in the database. For a hosted backend, where the dashboard's
// first-run setup page is disabled (it only works on the backend PC itself).
//
//   PowerShell:
//     $env:DATABASE_URL = "<hosted database URL>"      # or leave unset to use BOC_Backend/.env
//     node tools/create-admin.js --name "Training Admin" --email admin@example.com
//
// The password is typed in (not echoed) or taken from ADMIN_PASSWORD. Nothing is printed except the result.
require("dotenv").config({ quiet: true });
const readline = require("readline");
const { prisma } = require("../training/db");
const auth = require("../training/auth");
const { ROLES } = require("../training/constants");
const { audit } = require("../training/audit");

function arg(name) {
  const i = process.argv.indexOf("--" + name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

function askHidden(question) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = s => { if (s.includes(question)) rl.output.write(s); };
    rl.question(question, answer => { rl.close(); process.stdout.write("\n"); resolve(answer); });
  });
}

(async () => {
  const name = (arg("name") || "").trim();
  const email = (arg("email") || "").trim().toLowerCase();
  if (name.length < 2 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    console.error('Usage: node tools/create-admin.js --name "Full Name" --email you@example.com');
    process.exit(2);
  }
  const password = process.env.ADMIN_PASSWORD || await askHidden("Password (min 10 chars, letters and numbers): ");
  const problem = auth.passwordProblem(password);
  if (problem) { console.error(problem); process.exit(2); }
  if (await prisma.user.findUnique({ where: { email } })) { console.error("A user with that email already exists."); process.exit(1); }
  const user = await prisma.user.create({ data: { name, email, role: ROLES.ADMIN, passwordHash: auth.hashPassword(password) } });
  await audit({ user, action: "auth.setup_admin", entityType: "User", entityId: user.id, details: { via: "create-admin script" } });
  console.log(`Administrator ${email} created.`);
  await prisma.$disconnect();
})().catch(async e => { console.error(e.message); process.exit(1); });
