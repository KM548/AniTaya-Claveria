import "dotenv/config";
import { db } from "./db.js";
import { closeMongoStorage, initializeMongoStorage, runMongoStorageExclusive } from "./mongo-storage.js";

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error("Usage: npm run admin:promote -- user@example.com");
  process.exitCode = 1;
} else {
  try {
    await initializeMongoStorage();
    const result = await runMongoStorageExclusive(() =>
      db.prepare("UPDATE users SET role = 'admin' WHERE email = ?").run(email));
    if (!result.changes) {
      console.error(`No account found for ${email}. Register that account first.`);
      process.exitCode = 1;
    } else {
      console.log(`Administrator access granted to ${email}.`);
    }
  } finally {
    await closeMongoStorage();
  }
}
