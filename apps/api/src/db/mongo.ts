import { MongoClient, type Db } from "mongodb";

export interface Mongo {
  client: MongoClient;
  db: Db;
}

/**
 * Connect with tight timeouts so no request hangs on a dead database (legacy H8):
 * server selection gives up after 5 s, sockets time out after 20 s, and the readiness
 * ping is raced against a short timer.
 * Throws if the initial connection fails; callers exit the process.
 */
export async function connectMongo(uri: string, dbName: string): Promise<Mongo> {
  const client = new MongoClient(uri, {
    appName: "tally-automation",
    serverSelectionTimeoutMS: 5_000,
    connectTimeoutMS: 5_000,
    socketTimeoutMS: 20_000,
    maxPoolSize: 20,
    // Optional fields set to `undefined` are omitted, not stored as null.
    ignoreUndefined: true,
  });
  await client.connect();
  const db = client.db(dbName);
  await db.command({ ping: 1 });
  return { client, db };
}

export async function pingDb(db: Db, timeoutMs = 2_000): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  try {
    return await Promise.race([db.command({ ping: 1 }).then(() => true as const), timeout]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
