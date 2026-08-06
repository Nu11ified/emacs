import { pbkdf2Sync, randomBytes } from "node:crypto";

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const password = Buffer.concat(chunks).toString("utf8");
if (password.length < 16) {
  process.stderr.write("Password must contain at least 16 characters.\n");
  process.exit(1);
}
const salt = randomBytes(32);
const hash = pbkdf2Sync(password, salt, 600_000, 32, "sha256");
process.stdout.write(`${salt.toString("base64")}\n${hash.toString("base64")}\n`);
