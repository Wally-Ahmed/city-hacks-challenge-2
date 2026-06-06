// Local MongoDB — stores what the CriticalAsset API can't: the student's phone,
// the phone↔work-order links, append-only change-requests, and notification log.
// Server-only. Cached across dev hot-reloads to avoid connection storms.

import { MongoClient, type Db, type Collection } from "mongodb";

const uri = process.env.MONGODB_URI ?? "mongodb://localhost:27017";
const dbName = process.env.MONGODB_DB ?? "cityhacks";

export interface StudentDoc {
  phone: string; // normalized E.164-ish
  name?: string | null;
  workOrderIds: string[];
  createdAt: Date;
  updatedAt: Date;
}
export interface ConversationDoc {
  conversationId: string;
  phone?: string | null;
  channel: "web" | "whatsapp" | "twilio" | "telegram";
  messages: { role: string; content: string; at: Date }[];
  reportDraft?: string | null;
  cancelArmed?: boolean;
  status: "active" | "submitted";
  createdAt: Date;
  updatedAt: Date;
}
export interface ChangeRequestDoc {
  workOrderId: string;
  phone: string;
  note: string;
  fileIds: string[];
  createdAt: Date;
}
export interface NotificationDoc {
  workOrderId: string;
  phone: string;
  lastStatusSent?: string | null;
  history: { at: Date; text: string }[];
}

// Cache the connect() promise on globalThis so hot reloads reuse one client.
const globalForMongo = globalThis as unknown as {
  __mongoClientPromise?: Promise<MongoClient>;
};

function clientPromise(): Promise<MongoClient> {
  if (!globalForMongo.__mongoClientPromise) {
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 3000 });
    // Don't cache a failed connection. If the first connect rejects (e.g. Mongo
    // started after the app, or a transient outage), clear the cache so the next
    // call retries with a fresh client instead of replaying a dead one forever.
    globalForMongo.__mongoClientPromise = client.connect().catch((err) => {
      globalForMongo.__mongoClientPromise = undefined;
      throw err;
    });
  }
  return globalForMongo.__mongoClientPromise;
}

export async function getDb(): Promise<Db> {
  return (await clientPromise()).db(dbName);
}

export async function collections(): Promise<{
  students: Collection<StudentDoc>;
  conversations: Collection<ConversationDoc>;
  changeRequests: Collection<ChangeRequestDoc>;
  notifications: Collection<NotificationDoc>;
}> {
  const db = await getDb();
  return {
    students: db.collection<StudentDoc>("students"),
    conversations: db.collection<ConversationDoc>("conversations"),
    changeRequests: db.collection<ChangeRequestDoc>("changeRequests"),
    notifications: db.collection<NotificationDoc>("notifications"),
  };
}

/** Normalize a phone to a comparable key (digits, leading + preserved). */
export function normalizePhone(raw: string): string {
  const trimmed = raw.trim();
  const plus = trimmed.startsWith("+");
  const digits = trimmed.replace(/[^\d]/g, "");
  return (plus ? "+" : "") + digits;
}

/** Link a student (by phone) to a work order; creates the student if new. */
export async function linkStudentToOrder(
  phone: string,
  workOrderId: string,
  name?: string | null,
): Promise<void> {
  const { students } = await collections();
  const now = new Date();
  await students.updateOne(
    { phone: normalizePhone(phone) },
    {
      $setOnInsert: { phone: normalizePhone(phone), createdAt: now },
      $set: { updatedAt: now, ...(name ? { name } : {}) },
      $addToSet: { workOrderIds: workOrderId },
    },
    { upsert: true },
  );
}

export async function getStudentByPhone(
  phone: string,
): Promise<StudentDoc | null> {
  const { students } = await collections();
  return students.findOne({ phone: normalizePhone(phone) });
}

/** The student linked to a given work order (for dashboard→student push). */
export async function getStudentByOrder(
  workOrderId: string,
): Promise<StudentDoc | null> {
  const { students } = await collections();
  return students.findOne({ workOrderIds: workOrderId });
}

export async function addChangeRequest(
  doc: Omit<ChangeRequestDoc, "createdAt">,
): Promise<void> {
  const { changeRequests } = await collections();
  await changeRequests.insertOne({ ...doc, createdAt: new Date() });
}

export async function getChangeRequests(
  workOrderId: string,
): Promise<ChangeRequestDoc[]> {
  const { changeRequests } = await collections();
  return changeRequests
    .find({ workOrderId })
    .sort({ createdAt: -1 })
    .toArray();
}

export async function recordNotification(
  workOrderId: string,
  phone: string,
  text: string,
  status: string,
): Promise<void> {
  const { notifications } = await collections();
  await notifications.updateOne(
    { workOrderId, phone: normalizePhone(phone) },
    {
      $set: { lastStatusSent: status },
      $push: { history: { at: new Date(), text } },
      $setOnInsert: { workOrderId, phone: normalizePhone(phone) },
    },
    { upsert: true },
  );
}

/** True when Mongo is reachable (used to degrade gracefully). */
export async function mongoHealthy(): Promise<boolean> {
  try {
    await (await getDb()).command({ ping: 1 });
    return true;
  } catch {
    return false;
  }
}
