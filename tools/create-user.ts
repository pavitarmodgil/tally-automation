/**
 * Bootstrap or add a staff user:
 *   node tools/create-user.ts --username asha --name "Asha Rao" --role owner
 * The password is read from the NEW_USER_PASSWORD environment variable or prompted
 * (input hidden). Reads MONGO_URI / MONGO_DB_NAME from the repo-root .env.
 * The legacy bcrypt ADMIN_PASSWORD_HASH is not migrated (see docs/OWNER_CHECKLIST.md).
 */
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { ROLES, type Role } from "@tally/core";
import {
  collections,
  connectMongo,
  createLogger,
  createUser,
  ensureIndexes,
  loadEnvFile,
  systemClock,
  type AppContext,
} from "@tally/api";

export async function promptHidden(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const write = (rl as unknown as { _writeToOutput?: (s: string) => void })._writeToOutput;
  let asked = false;
  (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
    if (!asked) {
      asked = true;
      process.stdout.write(s);
    }
  };
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      if (write) (rl as unknown as { _writeToOutput: typeof write })._writeToOutput = write;
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      username: { type: "string" },
      name: { type: "string" },
      role: { type: "string", default: "owner" },
    },
  });
  if (!values.username || !values.name || !ROLES.includes(values.role as Role)) {
    console.error(
      `Usage: node tools/create-user.ts --username <u> --name "<full name>" --role <${ROLES.join("|")}>`,
    );
    process.exit(2);
  }
  loadEnvFile();
  const uri = process.env.MONGO_URI;
  if (!uri) {
    console.error("MONGO_URI is not set (repo-root .env).");
    process.exit(2);
  }
  const password =
    process.env.NEW_USER_PASSWORD ?? (await promptHidden("Password (10+ characters): "));
  const { client, db } = await connectMongo(uri, process.env.MONGO_DB_NAME ?? "tally_automation");
  try {
    const col = collections(db);
    await ensureIndexes(col);
    const ctx = {
      col,
      clock: systemClock,
      logger: createLogger("silent"),
    } as unknown as AppContext;
    const user = await createUser(
      ctx,
      { kind: "system", id: "create-user", name: "create-user CLI" },
      {
        username: values.username,
        name: values.name,
        role: values.role as Role,
        password,
      },
    );
    console.log(`Created ${user.role} "${user.username}".`);
  } finally {
    await client.close();
  }
}

if (import.meta.main) {
  main().catch((err: unknown) => {
    console.error((err as Error).message);
    process.exit(1);
  });
}
