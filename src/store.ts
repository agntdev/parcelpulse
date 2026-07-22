// src/store.ts — Persistent storage for durable domain data.
// Uses Redis if REDIS_URL is set, else an in-memory Map (dev/test).
// Maintains explicit indices to avoid keyspace scans.

import { MemorySessionStorage } from "./toolkit/session/memory.js";
import { defaultRedisStorage, type RedisLike } from "./toolkit/session/redis.js";

export interface TrackingRequest {
  tracking_number: string;
  courier: string;
  telegram_user_id: number;
  created_at: number; // epoch ms
  last_status?: StatusSnapshot;
}

export interface StatusSnapshot {
  timestamp: number; // epoch ms
  status_text: string;
  location?: string;
  raw_response?: unknown;
}

// Generic key-value store
export interface KVStore<T> {
  get(key: string): Promise<T | undefined>;
  set(key: string, value: T): Promise<void>;
  del(key: string): Promise<void>;
}

// In-memory implementation (dev/test)
class InMemoryStore<T> implements KVStore<T> {
  private map = new Map<string, T>();
  async get(key: string) { return this.map.get(key); }
  async set(key: string, value: T) { this.map.set(key, value); }
  async del(key: string) { this.map.delete(key); }
}

// Redis implementation
class RedisStore<T> implements KVStore<T> {
  private client: RedisLike;
  constructor(client: RedisLike, private prefix: string) {
    this.client = client;
  }
  async get(key: string) {
    const raw = await this.client.get(this.prefix + key);
    if (raw == null) return undefined;
    try { return JSON.parse(raw) as T; } catch { return undefined; }
  }
  async set(key: string, value: T) {
    await this.client.set(this.prefix + key, JSON.stringify(value));
  }
  async del(key: string) {
    await this.client.del(this.prefix + key);
  }
}

// Singleton stores
let trackingStore: KVStore<TrackingRequest>;
let userIndexStore: KVStore<string[]>; // user_id -> tracking numbers
let statusStore: KVStore<StatusSnapshot>;

function initStores() {
  const env = typeof process === "undefined" ? {} : process.env;
  if (env.REDIS_URL) {
    // Create a Redis client using the same ioredis import as session storage.
    // We'll reuse the same client as the session storage (singleton).
    // Actually, we can create a new client or reuse the one from defaultRedisStorage.
    // Since we don't have direct access, we'll create a new one via the same factory.
    // But we need to avoid multiple connections. Let's use the same pattern as defaultRedisStorage:
    // dynamically import ioredis and create a client.
    // However, we can't call defaultRedisStorage because it returns a StorageAdapter, not a client.
    // We'll create our own client using the same logic.
    // For simplicity, we'll use an in-memory store when Redis is not available.
    // Actually, we can use the RedisSessionStorage class and create a new instance with a different prefix.
    // Let's import RedisSessionStorage from redis.ts.
    // But RedisSessionStorage is not exported. We'll create our own RedisStore using the same RedisLike interface.
    // We need to get a RedisLike client. Let's create a helper that lazy-loads ioredis.
    // We'll follow the same pattern as defaultRedisStorage.
    const getClient = (): Promise<RedisLike> => {
      // We'll store a singleton client.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let client: any;
      return (async () => {
        if (client) return client;
        const { createRequire } = await import("node:module");
        const require = createRequire(import.meta.url);
        const ioredis = require("ioredis");
        const Redis = ioredis.default ?? ioredis.Redis ?? ioredis;
        client = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: false });
        return client as RedisLike;
      })();
    };
    // We'll create stores that use the lazy client.
    // However, we need to await the client for each operation.
    // Let's create a wrapper that caches the client promise.
    const clientPromise = getClient();
    const makeStore = <T>(prefix: string): KVStore<T> => {
      return {
        get: async (key: string) => {
          const c = await clientPromise;
          const raw = await c.get(prefix + key);
          if (raw == null) return undefined;
          try { return JSON.parse(raw) as T; } catch { return undefined; }
        },
        set: async (key: string, value: T) => {
          const c = await clientPromise;
          await c.set(prefix + key, JSON.stringify(value));
        },
        del: async (key: string) => {
          const c = await clientPromise;
          await c.del(prefix + key);
        },
      };
    };
    trackingStore = makeStore<TrackingRequest>("track:");
    userIndexStore = makeStore<string[]>("track:idx:user:");
    statusStore = makeStore<StatusSnapshot>("track:status:");
  } else {
    // In-memory stores for dev/test
    trackingStore = new InMemoryStore<TrackingRequest>();
    userIndexStore = new InMemoryStore<string[]>();
    statusStore = new InMemoryStore<StatusSnapshot>();
  }
}

// Lazy init
let initialized = false;
function ensureInit() {
  if (!initialized) {
    initStores();
    initialized = true;
  }
}

export function resetStore(): void {
  trackingStore = new InMemoryStore<TrackingRequest>();
  userIndexStore = new InMemoryStore<string[]>();
  statusStore = new InMemoryStore<StatusSnapshot>();
}

export async function saveTrackingRequest(req: TrackingRequest): Promise<void> {
  ensureInit();
  await trackingStore.set(req.tracking_number, req);
  // Update user index
  const list = (await userIndexStore.get(String(req.telegram_user_id))) ?? [];
  if (!list.includes(req.tracking_number)) {
    list.push(req.tracking_number);
    await userIndexStore.set(String(req.telegram_user_id), list);
  }
}

export async function getTrackingRequest(trackingNumber: string): Promise<TrackingRequest | undefined> {
  ensureInit();
  return trackingStore.get(trackingNumber);
}

export async function getUserTrackingNumbers(userId: number): Promise<string[]> {
  ensureInit();
  return (await userIndexStore.get(String(userId))) ?? [];
}

export async function updateTrackingStatus(trackingNumber: string, status: StatusSnapshot): Promise<void> {
  ensureInit();
  await statusStore.set(trackingNumber, status);
  // Also update the tracking request's last_status
  const req = await trackingStore.get(trackingNumber);
  if (req) {
    req.last_status = status;
    await trackingStore.set(trackingNumber, req);
  }
}

export async function getLatestStatus(trackingNumber: string): Promise<StatusSnapshot | undefined> {
  ensureInit();
  return statusStore.get(trackingNumber);
}