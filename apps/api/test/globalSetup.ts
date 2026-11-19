/**
 * Starts one in-memory MongoDB replica set for the whole test run. Each test file
 * uses its own database name, so files can run in parallel.
 */
import { MongoMemoryReplSet } from "mongodb-memory-server";

let replSet: MongoMemoryReplSet | undefined;

export async function globalSetup(): Promise<void> {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  process.env.TEST_MONGO_URI = replSet.getUri();
}

export async function globalTeardown(): Promise<void> {
  await replSet?.stop();
}
