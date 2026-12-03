const readline = require("readline/promises");
const { stdin, stdout } = require("process");
const argon2 = require("argon2");
const qrcode = require("qrcode");
const { Pool } = require("pg");
const { generateSecret, matchingStep } = require("../services/totp");
const { encryptSecret } = require("../services/secret-encryption");
const brand = require("../config/brand");

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  if (!process.env.TOTP_ENC_KEY) throw new Error("TOTP_ENC_KEY is required");
  const prompt = readline.createInterface({ input: stdin, output: stdout });
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const count = await pool.query("SELECT count(*)::int AS count FROM admin_users");
    if (count.rows[0].count > 0) throw new Error("An admin account already exists; use an owner invitation instead.");
    const email = (await prompt.question("Owner email: ")).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new Error("Enter a valid email address.");
    const password = await prompt.question("Password (minimum 12 characters): ");
    if (password.length < 12 || password.length > 1024) throw new Error("Password must contain 12 to 1024 characters.");
    const secret = generateSecret();
    const uri = `otpauth://totp/${encodeURIComponent(`${brand.name}:${email}`)}?secret=${secret}&issuer=${encodeURIComponent(brand.name)}&algorithm=SHA1&digits=6&period=30`;
    stdout.write("Scan this QR code with Google Authenticator or another TOTP app:\n");
    stdout.write(await qrcode.toString(uri, { type: "terminal", small: true }));
    stdout.write(`Manual setup key (keep private): ${secret}\n`);
    stdout.write("If entering it manually, use Time based codes in Google Authenticator.\n");
    stdout.write("Enter the current six-digit code from the app to activate the first owner.\n");
    let code;
    let step;
    do {
      code = (await prompt.question("Enter the current 6-digit code: ")).trim();
      step = matchingStep(secret, code);
      if (step === null) stdout.write("Code did not verify; try the current code again.\n");
    } while (step === null);
    await pool.query(
      "INSERT INTO admin_users (email, password_hash, totp_secret_enc, role, active, totp_last_step) VALUES ($1, $2, $3, 'owner', true, $4)",
      [email, await argon2.hash(password, { type: argon2.argon2id }), Buffer.from(encryptSecret(secret), "base64"), step]
    );
    stdout.write(`Owner account created for ${email}.\n`);
  } finally {
    prompt.close();
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Owner creation failed:", error.message);
  process.exitCode = 1;
});
