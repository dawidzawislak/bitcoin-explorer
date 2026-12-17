import "server-only";
import { Redis } from "ioredis";

let client: Redis | null | undefined;

/** Shared Redis connection, or `null` when REDIS_URL is not configured. */
export function getRedis(): Redis | null {
  if (client !== undefined) return client;
  const url = process.env.REDIS_URL;
  if (!url) {
    client = null;
    return client;
  }
  client = new Redis(url, {
    maxRetriesPerRequest: 1,
    lazyConnect: true,
    enableOfflineQueue: false,
  });
  client.on("error", (err) => console.error("[redis]", err.message));
  return client;
}
