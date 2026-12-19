const { database, io, issuePasswordReset, validEmail } = require('../server');

const email = (process.argv[2] || '').trim().toLowerCase();
const account = validEmail(email) ? database.prepare('SELECT id FROM accounts WHERE email = ?').get(email) : null;
if (process.argv.length !== 3 || !validEmail(email)) {
  console.error('Usage: node scripts/create-password-reset.js host@example.com');
  process.exitCode = 1;
} else if (!account) {
  console.error('No registered account uses this email address.');
  process.exitCode = 1;
} else {
  const reset = issuePasswordReset(account.id);
  console.log(`Share this single-use reset code privately with ${email}:`);
  console.log(reset.code);
  console.log(`Expires: ${new Date(reset.expiresAt).toISOString()}`);
}
io.close();
database.close();
