
function getDepositFinalCredit(paidAmount: number, rawBonusOption?: string, _reqFinalCredit?: number): { finalCredit: number, bonusAmount: number } {
  const deposit = Math.max(0, Math.round(Number(paidAmount) || 0));
  if (deposit <= 0) return { finalCredit: 0, bonusAmount: 0 };

  let bonusPercent = 0;
  if (rawBonusOption) {
    const opt = String(rawBonusOption).toLowerCase();
    if (opt.includes("100") || opt.includes("welcome") || opt.includes("double")) bonusPercent = 100;
    else if (opt.includes("50") || opt.includes("sports")) bonusPercent = 50;
    else if (opt.includes("20") || opt.includes("regular")) bonusPercent = 20;
    else if (opt.includes("10") || opt.includes("cashback")) bonusPercent = 10;
  }

  // Only apply bonus if bonus option is explicitly selected or requested
  const bonusAmount = Math.round(deposit * (bonusPercent / 100));
  const finalCredit = deposit + bonusAmount;
  return { finalCredit, bonusAmount };
}


function isGenericUid(u: any): boolean {
  if (!u) return true;
  const str = String(u).trim().toLowerCase();
  return (
    str === "" ||
    str === "sn777_user" ||
    str === "sn777" ||
    str === "user" ||
    str === "null" ||
    str === "undefined" ||
    str === "সম্পূর্ণ নাম" ||
    str === "ব্যবহারকারী" ||
    str.startsWith("guest_")
  );
}

import fs from "fs";
import express from "express";
import compression from "compression";
import path from "path";
import { fileURLToPath } from "url";
const appDir = process.cwd();
import crypto from "crypto";

import { initializeApp as initAdminApp, getApps as getAdminApps, cert as adminCert } from "firebase-admin/app";
import { getFirestore as getAdminFirestore } from "firebase-admin/firestore";
import { getAuth as getAdminAuth } from "firebase-admin/auth";

import {
  parseSms,
  getSmsSettings,
  saveSmsSettings,
  getSmsLogs,
  saveSmsLog,
  getVerifiedSmsPool,
  addToVerifiedPool,
  findMatchingSmsInPool,
  claimPoolSms,
  type ParsedSms,
  type SmsLog,
  type VerifiedSmsPoolItem,
  type SmsSettings
} from "./sms_verifier.ts";
import {
  GOPAY_APP_ID,
  GOPAY_SECRET_KEY,
  GOPAY_BASE_URL,
  GOPAY_API_URL,
  GOPAY_BALANCE_URL,
  generateCleanOrderId,
  formatGoPayOrderDate,
  generateGoPaySign,
  calculateGoPaySignDetails,
  buildGoPayPayload,
  sendGoPayCaptureRequest
} from "./gopay_gateway.ts";
import {
  getCachedNexusCatalog,
  syncNexusCatalog,
  launchNexusGame,
  getNexusConfig,
  getNexusUserBalance,
  transferSyncToNexus,
  transferPullFromNexus,
  getBigBangApiKey,
  getBigBangBdtPerUsd,
  isSandboxKey,
  fetchBigBangAccountStatus,
  type NexusCatalog
} from "./nexusggr_service.ts";
// Process safety
process.on("uncaughtException", (err) => {
  console.error("[Server Process Uncaught Exception]:", err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[Server Process Unhandled Rejection]:", reason);
});

// Create server
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(compression({
  threshold: 1024,
  level: 6,
  filter: (req, res) => {
    if (req.headers["x-no-compression"] || req.path === "/api/admin/presence-stream") return false;
    return compression.filter(req, res);
  }
}));
const argv = process.argv.slice(2);
function getCmdArg(flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  return idx !== -1 ? argv[idx + 1] : undefined;
}
const PORT = parseInt(process.env.PORT || getCmdArg("--host-port") || getCmdArg("--port") || "3000", 10);
const HOST = process.env.HOST || getCmdArg("--host") || "0.0.0.0";

function redactUrlForLog(rawUrl: string): string {
  return String(rawUrl || "").replace(/([?&](?:secret|token|auth_token|password|key|sig|signature)=)[^&]*/gi, "$1[REDACTED]");
}

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
  const p = String(req.path || "").toLowerCase();
  if (p.startsWith("/api/") || p.startsWith("/admin") || p.startsWith("/cashier") || p.startsWith("/gopay") || p.endsWith(".php")) {
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
  } else if (req.method === "GET" && (p === "/" || p.endsWith(".html") || !p.includes("."))) {
    res.setHeader("X-Robots-Tag", "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1");
  }
  const isNoisy = p === "/api/health" || p === "/api/user-presence" || /\.(webp|png|jpg|jpeg|svg|gif|ico|css|js|mjs|woff2?|json)$/i.test(p);
  if (!isNoisy) {
    console.log(`${new Date().toISOString()} - ${req.method} ${redactUrlForLog(req.url)}`);
  }
  next();
});


app.use((req, res, next) => {
  const host = (req.headers["x-forwarded-host"] || req.headers.host || "").toString().toLowerCase();
  if (host.includes("sn777.top")) {
    return res.redirect(301, `https://sn777.site${req.originalUrl || req.url || ""}`);
  }
  next();
});

function isAllowedCorsOrigin(origin: string): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    const h = parsed.hostname.toLowerCase();
    const envAppOrigin = (process.env.APP_URL || "").trim().toLowerCase();
    if (envAppOrigin && origin.toLowerCase() === envAppOrigin.replace(/\/+$/, "")) return true;
    return (
      h === "sn777.site" ||
      h === "www.sn777.site" ||
      h === "localhost" ||
      h === "127.0.0.1" ||
      h.endsWith(".run.app") ||
      h.endsWith(".aistudio.google.com") ||
      h.endsWith(".scf.usercontent.goog")
    );
  } catch {
    return false;
  }
}

app.use((req, res, next) => {
  const origin = String(req.headers.origin || "").trim();
  if (isAllowedCorsOrigin(origin)) {
    res.header("Access-Control-Allow-Origin", origin);
    res.header("Access-Control-Allow-Credentials", "true");
    res.header("Vary", "Origin");
  }
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS, PATCH");
  res.header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With, X-Affiliate-Token");
  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  next();
});
app.use(express.json({
  limit: "50mb",
  verify: (req: any, _res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));
app.use(express.text({ type: ["text/*", "application/*"], limit: "50mb" }));
app.use((err: any, _req: any, res: any, next: any) => {
  if (err && (err.type === "entity.too.large" || err.status === 413)) {
    return res.status(413).json({ success: false, error: "Payload too large. Please upload a smaller file." });
  }
  next(err);
});
app.use((req, _res, next) => {
  if (typeof req.body === "string" && req.body.trim().startsWith("{")) {
    try {
      req.body = JSON.parse(req.body);
    } catch (e) {}
  }
  next();
});

// Circuit breaker for Firestore quota exhaustion to prevent hanging requests
let firestoreQuotaExceededUntil = 0;
let cachedDepositsSafe: any[] = [];
let lastDepositsFetchAt = 0;
let cachedWithdrawalsSafe: any[] = [];
let lastWithdrawalsFetchAt = 0;

function isFirestoreQuotaError(err: any): boolean {
  const msg = String(err?.message || err || "");
  return (
    err?.code === 8 ||
    err?.status === 429 ||
    msg.includes("Quota exceeded") ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.includes("resource-exhausted")
  );
}

function markFirestoreQuotaBlocked(err?: any, durationMs: number = 300000) {
  if (!err || isFirestoreQuotaError(err)) {
    const nextUntil = Date.now() + durationMs;
    if (nextUntil > firestoreQuotaExceededUntil) {
      firestoreQuotaExceededUntil = nextUntil;
      console.warn(`[Firestore Circuit Breaker] Quota exceeded — pausing Firestore calls for ${Math.round(durationMs / 1000)}s`);
    }
  }
}

// Durable Firestore Outbox Sync Queue (persists writes when Firestore quota is exhausted and replays automatically after reset)
const FS_SYNC_QUEUE_FILE = path.join(process.cwd(), "data", "firestore_sync_queue.json");
let isFlushingFsQueue = false;

interface FirestoreSyncTask {
  key: string;
  collection: string;
  docId: string;
  data: Record<string, any>;
  deltaBalance?: number;
  updatedAt: string;
}

function getFirestoreSyncQueue(): FirestoreSyncTask[] {
  try {
    if (fs.existsSync(FS_SYNC_QUEUE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(FS_SYNC_QUEUE_FILE, "utf8"));
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch (e) {}
  return [];
}

function saveFirestoreSyncQueue(queue: FirestoreSyncTask[]) {
  try {
    fs.mkdirSync(path.dirname(FS_SYNC_QUEUE_FILE), { recursive: true });
    fs.writeFileSync(FS_SYNC_QUEUE_FILE, JSON.stringify(queue.slice(-2000), null, 2), "utf8");
  } catch (e) {}
}

function enqueueFirestoreSync(collection: string, docId: string, data: Record<string, any>) {
  if (!collection || !docId || !data || typeof data !== "object") return;
  try {
    const cleanData = { ...data };
    const deltaBal = typeof cleanData.__deltaBalance === "number" ? cleanData.__deltaBalance : 0;
    delete cleanData.__deltaBalance;

    const key = `${collection}/${docId}`;
    const queue = getFirestoreSyncQueue();
    const idx = queue.findIndex((t) => t.key === key);
    if (idx >= 0) {
      const prev = queue[idx];
      const mergedDelta = (prev.deltaBalance || 0) + deltaBal;
      const mergedData = { ...(prev.data || {}), ...cleanData };
      // If an explicit authoritative balance was just provided, clear older delta
      if (cleanData.balance !== undefined && deltaBal === 0) {
        queue[idx] = {
          key,
          collection,
          docId,
          data: mergedData,
          updatedAt: new Date().toISOString()
        };
      } else {
        queue[idx] = {
          key,
          collection,
          docId,
          data: mergedData,
          ...(mergedDelta !== 0 ? { deltaBalance: mergedDelta } : {}),
          updatedAt: new Date().toISOString()
        };
      }
    } else {
      queue.push({
        key,
        collection,
        docId,
        data: cleanData,
        ...(deltaBal !== 0 ? { deltaBalance: deltaBal } : {}),
        updatedAt: new Date().toISOString()
      });
    }
    saveFirestoreSyncQueue(queue);
  } catch (e) {}
}

async function safeFirestoreSet(collection: string, docId: string, data: Record<string, any>): Promise<boolean> {
  if (!collection || !docId || !data) return false;
  const hasDelta = typeof data.__deltaBalance === "number" && data.__deltaBalance !== 0;
  if (Date.now() < firestoreQuotaExceededUntil || hasDelta) {
    enqueueFirestoreSync(collection, docId, data);
    if (Date.now() < firestoreQuotaExceededUntil) return false;
    // Try flushing right away if quota circuit is clear and this was a delta operation
    flushFirestoreSyncQueue().catch(() => {});
    return true;
  }
  const db = getFirestoreDb();
  if (!db) {
    enqueueFirestoreSync(collection, docId, data);
    return false;
  }
  try {
    const cleanData = { ...data };
    delete cleanData.__deltaBalance;
    await Promise.race([
      db.collection(collection).doc(String(docId)).set(cleanData, { merge: true }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("firestore write timeout")), 1800))
    ]);
    return true;
  } catch (err: any) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaBlocked(err);
    }
    enqueueFirestoreSync(collection, docId, data);
    return false;
  }
}

async function flushFirestoreSyncQueue(): Promise<void> {
  if (isFlushingFsQueue || Date.now() < firestoreQuotaExceededUntil) return;
  const queue = getFirestoreSyncQueue();
  if (queue.length === 0) return;
  const db = getFirestoreDb();
  if (!db) return;

  isFlushingFsQueue = true;
  try {
    const remaining: FirestoreSyncTask[] = [...queue];
    let processed = 0;
    while (remaining.length > 0 && processed < 12 && Date.now() >= firestoreQuotaExceededUntil) {
      const task = remaining[0];
      try {
        const docRef = db.collection(task.collection).doc(String(task.docId));
        if (task.collection === "users" && typeof task.deltaBalance === "number" && task.deltaBalance !== 0) {
          const snap: any = await Promise.race([
            docRef.get(),
            new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2000))
          ]);
          const baseFs = snap && snap.exists ? (parseBalNum(snap.data()?.balance) ?? 0) : (getLocalUserBalanceExact(task.docId) ?? 0);
          const nextBal = Math.max(0, baseFs + task.deltaBalance).toFixed(2);
          const payload = {
            ...(task.data || {}),
            balance: nextBal,
            userBalance: nextBal,
            mainBalance: nextBal,
            updatedAt: new Date().toISOString()
          };
          await Promise.race([
            docRef.set(payload, { merge: true }),
            new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2000))
          ]);
          updateLocalUserBalance(task.docId, nextBal, 0, true);
        } else {
          await Promise.race([
            docRef.set(task.data || {}, { merge: true }),
            new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2000))
          ]);
        }
        remaining.shift();
        processed++;
      } catch (err: any) {
        if (isFirestoreQuotaError(err)) {
          markFirestoreQuotaBlocked(err);
        }
        break;
      }
    }
    saveFirestoreSyncQueue(remaining);
    if (processed > 0) {
      console.log(`[Firestore Sync Queue] Flushed ${processed} queued item(s); ${remaining.length} remaining.`);
    }
  } finally {
    isFlushingFsQueue = false;
  }
}

setInterval(() => {
  flushFirestoreSyncQueue().catch(() => {});
}, 30000);

async function getFirestoreDepositsSafe(adminApp: any) {
  const now = Date.now();
  if (now < firestoreQuotaExceededUntil) {
    return cachedDepositsSafe;
  }
  if (cachedDepositsSafe.length > 0 && now - lastDepositsFetchAt < 120000) {
    return cachedDepositsSafe;
  }
  try {
    const snap = await Promise.race([
      adminApp.firestore().collection("deposits").orderBy("timestamp", "desc").limit(100).get(),
      new Promise<any>((_, reject) => setTimeout(() => reject(new Error("firestore timeout")), 2500))
    ]);
    if (snap && snap.docs) {
      cachedDepositsSafe = snap.docs.map((d: any) => ({ id: d.id, order_no: d.id, ...d.data() }));
      lastDepositsFetchAt = Date.now();
      return cachedDepositsSafe;
    }
    return cachedDepositsSafe;
  } catch (err: any) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaBlocked(err);
    } else {
      console.error("Firestore SDK get deposits error:", err?.message || err);
    }
    return cachedDepositsSafe;
  }
}

async function getFirestoreWithdrawalsSafe(adminApp: any) {
  const now = Date.now();
  if (now < firestoreQuotaExceededUntil) {
    return cachedWithdrawalsSafe;
  }
  if (cachedWithdrawalsSafe.length > 0 && now - lastWithdrawalsFetchAt < 120000) {
    return cachedWithdrawalsSafe;
  }
  try {
    const wthSnap = await Promise.race([
      adminApp.firestore().collection("withdrawals").limit(100).get(),
      new Promise<any>((_, reject) => setTimeout(() => reject(new Error("firestore timeout")), 1500))
    ]);
    const list = wthSnap?.docs?.map((d: any) => ({ id: d.id, withdrawNo: d.id, ...d.data() })) || [];
    cachedWithdrawalsSafe = list;
    lastWithdrawalsFetchAt = Date.now();
    return list;
  } catch (err: any) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaBlocked(err);
    }
    return cachedWithdrawalsSafe;
  }
}

// Guaranteed REST API Fallback for Firestore using public Firebase Applet API key
const FIREBASE_APPLET_CONFIG_PATH = path.join(process.cwd(), "firebase-applet-config.json");
let fbConfig: any = {};
if (fs.existsSync(FIREBASE_APPLET_CONFIG_PATH)) {
  try {
    fbConfig = JSON.parse(fs.readFileSync(FIREBASE_APPLET_CONFIG_PATH, "utf8"));
  } catch (e) {}
}

const FS_PROJECT_ID = fbConfig.projectId || "xbet-mobcash";
const DEFAULT_FS_DB_ID = "(default)";
const CUSTOM_FS_DB_ID = fbConfig.firestoreDatabaseId || "ai-studio-sn777site-c8c0dbda-551f-4b00-a0b0-12cb12672e48";
// Primary app Firestore DB is (default) for xbet-mobcash, while CUSTOM_FS_DB_ID is also synced/checked
const TARGET_FIRESTORE_DATABASE_ID = (FS_PROJECT_ID === "xbet-mobcash") ? DEFAULT_FS_DB_ID : CUSTOM_FS_DB_ID;
const FS_DB_ID = CUSTOM_FS_DB_ID;
const FS_API_KEY = fbConfig.apiKey || "AIzaSyAnjT1kOKf0WioVow4gQv63KUjIycn2FWI";

const paymentOrdersCache = new Map<string, { uid: string; username: string; phone: string; amount: number; preBalance?: number; time: number }>();

let firebaseAdminApp: any = null;

function getFirebaseAdmin() {
  if (firebaseAdminApp) return firebaseAdminApp;

  try {
    const apps = getAdminApps();
    let app = apps.length > 0 ? apps[0] : null;

    if (!app) {
      const rawKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
      if (rawKey && rawKey.trim() !== "{}" && rawKey.trim() !== "") {
        try {
          const serviceAccount = JSON.parse(rawKey);
          if (serviceAccount && serviceAccount.project_id) {
            app = initAdminApp({
              credential: adminCert(serviceAccount as any),
              projectId: serviceAccount.project_id
            });
          }
        } catch (e: any) {
          console.error("Firebase Admin service account parse notice:", e?.message);
        }
      }

      // Initialize with Cloud project ID / Application Default Credentials
      if (!app) {
        try {
          app = initAdminApp({
            projectId: FS_PROJECT_ID
          });
        } catch (adcErr: any) {
          console.warn("Firebase Admin default init notice:", adcErr?.message);
        }
      }
    }

    if (app) {
      firebaseAdminApp = {
        app,
        apps: [app],
        firestore: () => getAdminFirestore(app, TARGET_FIRESTORE_DATABASE_ID),
        customFirestore: () => getAdminFirestore(app, CUSTOM_FS_DB_ID),
        auth: () => getAdminAuth(app)
      };
      return firebaseAdminApp;
    }
  } catch (err: any) {
    console.error("Firebase Admin init error:", err?.message);
  }

  return null;
}

function getFirestoreDb() {
  const adminApp = getFirebaseAdmin();
  if (!adminApp) return null;
  try {
    return adminApp.firestore();
  } catch (err) {
    return null;
  }
}

function getCustomFirestoreDb() {
  const adminApp = getFirebaseAdmin();
  if (!adminApp) return null;
  try {
    if (CUSTOM_FS_DB_ID === TARGET_FIRESTORE_DATABASE_ID) return null;
    return adminApp.customFirestore();
  } catch (err) {
    return null;
  }
}

async function firestoreRestPatch(collectionPath: string, docId: string, fields: Record<string, any>, targetDbId?: string, authToken?: string): Promise<boolean> {
  if (Date.now() < firestoreQuotaExceededUntil) return false;
  try {
    const dbId = targetDbId || TARGET_FIRESTORE_DATABASE_ID || DEFAULT_FS_DB_ID;
    const url = `https://firestore.googleapis.com/v1/projects/${FS_PROJECT_ID}/databases/${dbId}/documents/${collectionPath}/${docId}?key=${FS_API_KEY}`;
    const firestoreFields: Record<string, any> = {};
    const updateMask: string[] = [];

    for (const [key, val] of Object.entries(fields)) {
      updateMask.push(`updateMask.fieldPaths=${encodeURIComponent(key)}`);
      if (typeof val === "boolean") {
        firestoreFields[key] = { booleanValue: val };
      } else if (typeof val === "number") {
        if (Number.isInteger(val)) {
          firestoreFields[key] = { integerValue: String(val) };
        } else {
          firestoreFields[key] = { doubleValue: val };
        }
      } else if (val === null || val === undefined) {
        firestoreFields[key] = { nullValue: null };
      } else {
        firestoreFields[key] = { stringValue: String(val) };
      }
    }

    const patchUrl = `${url}&${updateMask.join("&")}`;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (authToken && String(authToken).trim()) {
      headers["Authorization"] = `Bearer ${String(authToken).trim()}`;
    }
    const res = await fetch(patchUrl, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ fields: firestoreFields }),
      signal: AbortSignal.timeout(4000)
    });
    if (res.status === 429) {
      markFirestoreQuotaBlocked({ status: 429 });
      return false;
    }
    return res.ok;
  } catch (err: any) {
    console.warn(`[firestoreRestPatch] Error patching ${collectionPath}/${docId}:`, err?.message);
    return false;
  }
}

async function firestoreRestGet(collectionPath: string, docId: string, targetDbId?: string, authToken?: string): Promise<Record<string, any> | null> {
  if (Date.now() < firestoreQuotaExceededUntil) return null;
  try {
    const dbId = targetDbId || TARGET_FIRESTORE_DATABASE_ID || DEFAULT_FS_DB_ID;
    const url = `https://firestore.googleapis.com/v1/projects/${FS_PROJECT_ID}/databases/${dbId}/documents/${collectionPath}/${docId}?key=${FS_API_KEY}`;
    const headers: Record<string, string> = {};
    if (authToken && String(authToken).trim()) {
      headers["Authorization"] = `Bearer ${String(authToken).trim()}`;
    }
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(4000) });
    if (res.status === 429) {
      markFirestoreQuotaBlocked({ status: 429 });
      return null;
    }
    if (!res.ok) return null;
    const data = await res.json();
    const fields: Record<string, any> = {};
    if (data.fields) {
      for (const [k, v] of Object.entries<any>(data.fields)) {
        if (v.stringValue !== undefined) fields[k] = v.stringValue;
        else if (v.integerValue !== undefined) fields[k] = parseInt(v.integerValue, 10);
        else if (v.doubleValue !== undefined) fields[k] = v.doubleValue;
        else if (v.booleanValue !== undefined) fields[k] = v.booleanValue;
        else if (v.nullValue !== undefined) fields[k] = null;
      }
    }
    return fields;
  } catch (err: any) {
    return null;
  }
}

// --- Security Helpers: Session Secret, Password Hashing, Auth & Admin Verification, Rate Limiting ---
const SERVER_HMAC_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const PRIMARY_ADMIN_EMAIL = "sadinmiya120@gmail.com";
const RESERVED_USERNAMES = new Set(["admin", "superadmin", "administrator", "root", "support", "staff", "moderator", "system"]);

function hashUserPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `scrypt:${salt}:${hash}`;
}

function verifyUserPassword(password: string, storedHashOrPlain: string): boolean {
  if (!storedHashOrPlain || !password) return false;
  if (storedHashOrPlain.startsWith("scrypt:")) {
    const parts = storedHashOrPlain.split(":");
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    const derived = crypto.scryptSync(String(password), salt, 64);
    const expected = Buffer.from(expectedHex, "hex");
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  }
  const bufA = Buffer.from(String(password), "utf8");
  const bufB = Buffer.from(String(storedHashOrPlain), "utf8");
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function sanitizeUserForResponse(u: any): any {
  if (!u || typeof u !== "object") return u;
  const copy = { ...u };
  delete copy.password;
  delete copy.passwordHash;
  delete copy.secretKey;
  delete copy.otpHash;
  return copy;
}

function escapeHtml(str: any): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isValidSafeAssetFilename(name: string): boolean {
  return typeof name === "string" && /^[A-Za-z0-9._-]+$/.test(name) && !name.includes("..");
}

function parseCookies(req: any): Record<string, string> {
  const raw = String(req?.headers?.cookie || "");
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}

function getClientIp(req: any): string {
  const xff = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return xff || String(req.ip || req.socket?.remoteAddress || "unknown");
}

const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(key: string, maxRequests: number, windowMs: number): { ok: boolean; retryAfterSec: number } {
  const now = Date.now();
  const existing = rateLimitBuckets.get(key);
  if (!existing || now >= existing.resetAt) {
    rateLimitBuckets.set(key, { count: 1, resetAt: now + windowMs });
    if (rateLimitBuckets.size > 5000) {
      for (const [k, v] of rateLimitBuckets.entries()) {
        if (now >= v.resetAt) rateLimitBuckets.delete(k);
      }
    }
    return { ok: true, retryAfterSec: 0 };
  }
  existing.count += 1;
  if (existing.count > maxRequests) {
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)) };
  }
  return { ok: true, retryAfterSec: 0 };
}

function rateLimitMiddleware(bucketName: string, maxRequests: number, windowMs: number) {
  return (req: any, res: any, next: any) => {
    const ip = getClientIp(req);
    const result = checkRateLimit(`${bucketName}:${ip}`, maxRequests, windowMs);
    if (!result.ok) {
      res.setHeader("Retry-After", String(result.retryAfterSec));
      return res.status(429).json({ success: false, error: "Too many requests. Please try again later." });
    }
    next();
  };
}

const loginLockoutMap = new Map<string, { fails: number; lockedUntil: number }>();
const resetOtpChallenges = new Map<string, { challengeId: string; uid: string; username: string; phone: string; otpHmac: string; expiresAt: number; attempts: number }>();
const verifiedTokenCache = new Map<string, { uid: string; email: string; emailVerified: boolean; expiresAt: number }>();

function extractBearerOrQueryToken(req: any, allowQueryToken = false): string {
  const authHeader = String(req.headers.authorization || "").trim();
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  if (allowQueryToken) {
    const qTok = String(req.query?.token || req.query?.auth_token || "").trim();
    if (qTok) return qTok;
  }
  return "";
}

async function verifyFirebaseToken(req: any, allowQueryToken = false): Promise<{ uid: string; email: string; emailVerified: boolean; rawToken: string } | null> {
  const token = extractBearerOrQueryToken(req, allowQueryToken);
  if (!token || token.length < 20) return null;

  const cached = verifiedTokenCache.get(token);
  if (cached && cached.expiresAt > Date.now()) {
    return { uid: cached.uid, email: cached.email, emailVerified: cached.emailVerified, rawToken: token };
  }

  const adminApp = getFirebaseAdmin();
  if (adminApp) {
    try {
      const decoded = await adminApp.auth().verifyIdToken(token);
      if (decoded && decoded.uid) {
        const resObj = {
          uid: String(decoded.uid),
          email: String(decoded.email || "").toLowerCase(),
          emailVerified: Boolean(decoded.email_verified),
          expiresAt: Math.min(Date.now() + 120000, Number(decoded.exp || 0) * 1000 || Date.now() + 120000)
        };
        verifiedTokenCache.set(token, resObj);
        return { uid: resObj.uid, email: resObj.email, emailVerified: resObj.emailVerified, rawToken: token };
      }
    } catch {
      // Fallback to Firebase Auth REST lookup when Admin SDK lacks IAM token signing certs in local sandbox
    }
  }

  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const payloadJson = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    const expMs = Number(payloadJson?.exp || 0) * 1000;
    const aud = String(payloadJson?.aud || "");
    if (!expMs || Date.now() >= expMs || (aud && aud !== FS_PROJECT_ID)) return null;

    const restRes = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FS_API_KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: token }),
      signal: AbortSignal.timeout(5000)
    });
    if (!restRes.ok) return null;
    const data: any = await restRes.json().catch(() => null);
    const userRec = Array.isArray(data?.users) ? data.users[0] : null;
    if (!userRec || !userRec.localId) return null;

    const resObj = {
      uid: String(userRec.localId),
      email: String(userRec.email || "").toLowerCase(),
      emailVerified: Boolean(userRec.emailVerified),
      expiresAt: Math.min(Date.now() + 120000, expMs)
    };
    verifiedTokenCache.set(token, resObj);
    if (verifiedTokenCache.size > 1000) {
      const now = Date.now();
      for (const [k, v] of verifiedTokenCache.entries()) {
        if (now >= v.expiresAt) verifiedTokenCache.delete(k);
      }
    }
    return { uid: resObj.uid, email: resObj.email, emailVerified: resObj.emailVerified, rawToken: token };
  } catch {
    return null;
  }
}

async function isAdminIdentity(authUser: { uid: string; email: string; emailVerified: boolean; rawToken?: string } | null): Promise<boolean> {
  if (!authUser || !authUser.uid) return false;
  const allowEmails = new Set<string>([PRIMARY_ADMIN_EMAIL]);
  for (const e of String(process.env.ADMIN_EMAILS || "").split(",")) {
    const clean = e.trim().toLowerCase();
    if (clean) allowEmails.add(clean);
  }
  if (authUser.email && authUser.emailVerified && allowEmails.has(authUser.email.toLowerCase())) {
    return true;
  }
  const adminApp = getFirebaseAdmin();
  if (adminApp && Date.now() >= firestoreQuotaExceededUntil) {
    try {
      const docSnap = await Promise.race([
        adminApp.firestore().collection("admins").doc(authUser.uid).get(),
        new Promise<any>((_, r) => setTimeout(() => r(new Error("timeout")), 1500))
      ]).catch(() => null);
      if (docSnap && docSnap.exists) return true;
    } catch {}
  }
  try {
    const restAdmin = await firestoreRestGet("admins", authUser.uid, DEFAULT_FS_DB_ID, authUser.rawToken);
    if (restAdmin && Object.keys(restAdmin).length > 0) return true;
  } catch {}
  return false;
}

function getAllowQueryTokenForRoute(req: any): boolean {
  const p = String(req.path || "").toLowerCase();
  return p === "/api/admin/presence-stream" || p === "/pay.php" || p === "/gopay_pay.php" || p === "/cashier.php" || p === "/cashier";
}

async function requireAuth(req: any, res: any, next: any) {
  const verified = await verifyFirebaseToken(req, getAllowQueryTokenForRoute(req));
  if (!verified) {
    return res.status(401).json({ success: false, error: "Authentication required" });
  }
  const isAdmin = await isAdminIdentity(verified);
  req.auth = { ...verified, isAdmin };
  next();
}

async function requireAdmin(req: any, res: any, next: any) {
  const verified = await verifyFirebaseToken(req, getAllowQueryTokenForRoute(req) || String(req.path || "").startsWith("/admin/") || String(req.path || "").startsWith("/gopay"));
  if (!verified) {
    return res.status(401).json({ success: false, error: "Admin authentication required" });
  }
  const isAdmin = await isAdminIdentity(verified);
  if (!isAdmin) {
    return res.status(403).json({ success: false, error: "Forbidden: Admin privileges required" });
  }
  req.auth = { ...verified, isAdmin: true };
  next();
}

function resolveUserUidFromIdentifier(identifier: string): string {
  const clean = String(identifier || "").trim();
  if (!clean) return "";
  const store = getLocalUsersStore();
  if (store[clean]?.uid || store[clean]?.id) return String(store[clean].uid || store[clean].id);
  const lower = clean.toLowerCase();
  if (store[lower]?.uid || store[lower]?.id) return String(store[lower].uid || store[lower].id);
  for (const v of Object.values<any>(store)) {
    if (!v || typeof v !== "object") continue;
    if (v.uid === clean || v.id === clean || (v.username && String(v.username).toLowerCase() === lower) || (v.email && String(v.email).toLowerCase() === lower) || (v.phone && String(v.phone) === clean)) {
      return String(v.uid || v.id || "");
    }
  }
  return "";
}

function isOwnedByAuth(reqAuth: any, targetUid?: string, targetUsername?: string): boolean {
  if (!reqAuth || !reqAuth.uid) return false;
  if (reqAuth.isAdmin) return true;
  const authUid = String(reqAuth.uid).trim();
  if (targetUid && String(targetUid).trim() === authUid) return true;
  if (targetUid) {
    const resolvedFromUidArg = resolveUserUidFromIdentifier(String(targetUid));
    if (resolvedFromUidArg && resolvedFromUidArg === authUid) return true;
  }
  if (targetUsername) {
    const cleanU = String(targetUsername).trim();
    const resolvedUid = resolveUserUidFromIdentifier(cleanU);
    if (resolvedUid && resolvedUid === authUid) return true;
    const authEmailPrefix = reqAuth.email ? reqAuth.email.split("@")[0].toLowerCase() : "";
    if (!resolvedUid && authEmailPrefix && cleanU.toLowerCase() === authEmailPrefix) return true;
  }
  return false;
}

function signAffiliateToken(username: string): string {
  const payload = { u: String(username).trim(), exp: Date.now() + 7 * 24 * 60 * 60 * 1000 };
  const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", SERVER_HMAC_SECRET).update(`aff:${b64}`).digest("base64url");
  return `${b64}.${sig}`;
}

function verifyAffiliateToken(token: string): { username: string } | null {
  try {
    if (!token || !token.includes(".")) return null;
    const [b64, sig] = token.split(".", 2);
    const expectedSig = crypto.createHmac("sha256", SERVER_HMAC_SECRET).update(`aff:${b64}`).digest("base64url");
    if (sig.length !== expectedSig.length || !crypto.timingSafeEqual(Buffer.from(sig, "utf8"), Buffer.from(expectedSig, "utf8"))) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(b64, "base64url").toString("utf8"));
    if (!parsed?.u || !parsed?.exp || Date.now() > Number(parsed.exp)) return null;
    return { username: String(parsed.u) };
  } catch {
    return null;
  }
}

function setAffiliateSessionCookie(req: any, res: any, token: string) {
  const isHttps = req.secure || String(req.headers["x-forwarded-proto"] || "").includes("https");
  const attrs = [
    `sn777_aff_session=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    `Max-Age=${7 * 24 * 60 * 60}`,
    isHttps ? "SameSite=None" : "SameSite=Lax",
    ...(isHttps ? ["Secure", "Partitioned"] : [])
  ];
  res.setHeader("Set-Cookie", attrs.join("; "));
}

function clearAffiliateSessionCookie(req: any, res: any) {
  const isHttps = req.secure || String(req.headers["x-forwarded-proto"] || "").includes("https");
  const attrs = [
    "sn777_aff_session=",
    "Path=/",
    "HttpOnly",
    "Max-Age=0",
    isHttps ? "SameSite=None" : "SameSite=Lax",
    ...(isHttps ? ["Secure", "Partitioned"] : [])
  ];
  res.setHeader("Set-Cookie", attrs.join("; "));
}

async function requireAffiliateAuth(req: any, res: any, next: any) {
  const authHeader = String(req.headers.authorization || "").trim();
  const bearerToken = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  const hdrToken = String(req.headers["x-affiliate-token"] || "").trim();
  const cookies = parseCookies(req);
  const cookieToken = String(cookies["sn777_aff_session"] || "").trim();
  const affTok = hdrToken || bearerToken || cookieToken;
  const decodedAff = verifyAffiliateToken(affTok);
  if (decodedAff) {
    // Defense-in-depth CSRF check on state-changing requests authenticated solely by cookie
    if (!hdrToken && !bearerToken && ["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
      const origin = String(req.headers.origin || "");
      const hasXrw = Boolean(req.headers["x-requested-with"]);
      if (!hasXrw && origin && !isAllowedCorsOrigin(origin)) {
        return res.status(403).json({ success: false, error: "Invalid request origin" });
      }
    }
    req.affAuth = { username: decodedAff.username };
    return next();
  }
  // Allow site admins as well
  const fbUser = await verifyFirebaseToken(req, false);
  if (fbUser && await isAdminIdentity(fbUser)) {
    req.affAuth = { username: "*", isAdmin: true };
    return next();
  }
  return res.status(401).json({ success: false, error: "Affiliate authentication required" });
}

function signCashierToken(orderNo: string, amount: number, method: string, uid: string): string {
  const payload = { o: orderNo, a: Number(amount), m: method, u: uid, exp: Date.now() + 2 * 60 * 60 * 1000 };
  const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", SERVER_HMAC_SECRET).update(`cashier:${b64}`).digest("base64url");
  return `${b64}.${sig}`;
}

function verifyCashierToken(token: string, orderNo: string, uid: string): boolean {
  try {
    if (!token || !token.includes(".")) return false;
    const [b64, sig] = token.split(".", 2);
    const expectedSig = crypto.createHmac("sha256", SERVER_HMAC_SECRET).update(`cashier:${b64}`).digest("base64url");
    if (sig.length !== expectedSig.length || !crypto.timingSafeEqual(Buffer.from(sig, "utf8"), Buffer.from(expectedSig, "utf8"))) {
      return false;
    }
    const parsed = JSON.parse(Buffer.from(b64, "base64url").toString("utf8"));
    return Boolean(parsed && parsed.o === orderNo && parsed.u === uid && Date.now() <= Number(parsed.exp || 0));
  } catch {
    return false;
  }
}

// Firebase Authentication Proxy to bypass ISP, DNS, or browser-level blocks on identitytoolkit/securetoken
app.use("/api/auth-proxy", async (req, res) => {
  try {
    const rawUrl = (req.originalUrl || req.url || "").replace(/^\/api\/auth-proxy\/?/, "");
    const slashIdx = rawUrl.indexOf("/");
    if (slashIdx === -1) {
      return res.status(400).json({ error: "Invalid proxy target" });
    }
    const host = rawUrl.substring(0, slashIdx).toLowerCase();
    const pathAndQuery = rawUrl.substring(slashIdx + 1);
    const ALLOWED_PROXY_HOSTS = new Set(["identitytoolkit.googleapis.com", "securetoken.googleapis.com"]);
    if (!ALLOWED_PROXY_HOSTS.has(host) || rawUrl.includes("@") || pathAndQuery.includes("..") || pathAndQuery.includes("\\")) {
      return res.status(403).json({ error: "Forbidden proxy target" });
    }
    const targetUrl = `https://${host}/${pathAndQuery}`;

    const headers: Record<string, string> = {
      "Content-Type": "application/json"
    };

    for (const [key, value] of Object.entries(req.headers)) {
      if (['host', 'connection', 'content-length', 'cookie', 'origin', 'referer', 'accept-encoding', 'x-forwarded-for', 'x-real-ip'].includes(key.toLowerCase())) {
        continue;
      }
      if (typeof value === 'string') {
        headers[key] = value;
      }
    }

    const hasBody = !['GET', 'HEAD'].includes(req.method) && req.body && Object.keys(req.body).length > 0;
    const bodyPayload = hasBody ? (typeof req.body === "string" ? req.body : JSON.stringify(req.body)) : undefined;

    const response = await fetch(targetUrl, {
      method: req.method,
      headers: headers,
      body: bodyPayload,
      signal: AbortSignal.timeout(10000)
    });

    const bodyText = await response.text();
    res.status(response.status);

    response.headers.forEach((value, key) => {
      if (!['content-encoding', 'transfer-encoding', 'connection', 'content-security-policy', 'access-control-allow-origin'].includes(key.toLowerCase())) {
        res.setHeader(key, value);
      }
    });

    res.send(bodyText);
  } catch (err: any) {
    console.error("[Auth Proxy Error]:", err?.message);
    res.status(500).json({ error: "Auth Proxy failed", message: err?.message });
  }
});

// Password Reset OTP Challenge Request Endpoint
app.post("/api/request-reset-otp", rateLimitMiddleware("reset_otp", 4, 15 * 60 * 1000), async (req, res) => {
  try {
    const adminApp = getFirebaseAdmin();
    const { phone, username } = req.body || {};
    if (!phone || !username) {
      return res.status(400).json({ error: "ইউজারনেম এবং ফোন নাম্বার প্রদান করুন।" });
    }

    const cleanPhoneDigits = String(phone).replace(/\D/g, "").replace(/^88/, "");
    const stdPhone = cleanPhoneDigits.length === 10 && cleanPhoneDigits.startsWith("1") ? "0" + cleanPhoneDigits : cleanPhoneDigits;
    const formattedPhone = `+880 ${stdPhone}`;
    const cleanUserLower = String(username).trim().toLowerCase();

    if (!stdPhone || stdPhone.length !== 11 || RESERVED_USERNAMES.has(cleanUserLower) || cleanUserLower.includes("sadinmiya120")) {
      return res.status(400).json({ error: "এই একাউন্টের জন্য অটো রিসেট অনুমোদিত নয়।" });
    }

    let userId = "";
    let userData: any = null;

    const localStore = getLocalUsersStore();
    for (const v of Object.values<any>(localStore)) {
      if (!v || typeof v !== "object") continue;
      if (v.username && String(v.username).trim().toLowerCase() === cleanUserLower) {
        const vPhone = String(v.phone || "").replace(/\D/g, "").replace(/^88/, "");
        const vStdPhone = vPhone.length === 10 && vPhone.startsWith("1") ? "0" + vPhone : vPhone;
        if (vStdPhone && (vStdPhone === stdPhone || vPhone.endsWith(stdPhone))) {
          userData = v;
          userId = String(v.uid || v.id || "").trim();
          break;
        }
      }
    }

    if ((!userId || !userData) && adminApp && Date.now() >= firestoreQuotaExceededUntil) {
      try {
        const db = adminApp.firestore();
        const snap = await db.collection("users").where("username", "==", String(username).trim()).limit(1).get();
        if (!snap.empty) {
          const d = snap.docs[0].data() || {};
          const vPhone = String(d.phone || "").replace(/\D/g, "").replace(/^88/, "");
          const vStdPhone = vPhone.length === 10 && vPhone.startsWith("1") ? "0" + vPhone : vPhone;
          if (vStdPhone === stdPhone || vPhone.endsWith(stdPhone)) {
            userId = snap.docs[0].id;
            userData = d;
          }
        }
      } catch (fsErr: any) {
        if (isFirestoreQuotaError(fsErr)) markFirestoreQuotaBlocked(fsErr);
      }
    }

    if (!userId || !userData) {
      return res.status(404).json({ error: "ইউজারনেম এবং ফোন নাম্বার মিলছে না!" });
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const challengeId = `rst_${Date.now()}_${crypto.randomBytes(8).toString("hex")}`;
    const otpHmac = crypto.createHmac("sha256", SERVER_HMAC_SECRET).update(`${challengeId}:${otpCode}`).digest("hex");

    // Invalidate older challenges for this user
    for (const [k, v] of resetOtpChallenges.entries()) {
      if (v.uid === userId || Date.now() > v.expiresAt) {
        resetOtpChallenges.delete(k);
      }
    }

    resetOtpChallenges.set(challengeId, {
      challengeId,
      uid: userId,
      username: String(userData.username || username).trim(),
      phone: formattedPhone,
      otpHmac,
      expiresAt: Date.now() + 10 * 60 * 1000,
      attempts: 0
    });

    if (SN_BOT_TOKEN && SN_GROUP_ID) {
      const msg = `🔐 Password Reset OTP\n👤 User: ${userData.username || username}\n📱 Phone: ${formattedPhone}\n🔑 OTP Code: ${otpCode}\n⏳ Valid: 10 minutes`;
      safeFetchJsonWithRetry(`https://api.telegram.org/bot${SN_BOT_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: SN_GROUP_ID.trim(), text: msg })
      }, 1).catch(() => {});
    }

    return res.json({
      success: true,
      challengeId,
      expiresInSec: 600,
      message: "ভেরিফিকেশন কোড পাঠানো হয়েছে! অনুগ্রহ করে সাপোর্ট/টেলিগ্রাম থেকে প্রাপ্ত ৬ ডিজিটের কোডটি দিন।"
    });
  } catch (err: any) {
    console.error("Request reset OTP error:", err?.message);
    return res.status(500).json({ error: "ভেরিফিকেশন কোড পাঠাতে সমস্যা হয়েছে।" });
  }
});

app.get("/api/admin/reset-requests", requireAdmin, (_req, res) => {
  const now = Date.now();
  const active: any[] = [];
  for (const c of resetOtpChallenges.values()) {
    if (c.expiresAt > now) {
      active.push({
        challengeId: c.challengeId,
        uid: c.uid,
        username: c.username,
        phone: c.phone,
        expiresAt: new Date(c.expiresAt).toISOString(),
        attempts: c.attempts
      });
    }
  }
  return res.json({ success: true, requests: active });
});

// Password Reset Endpoint (Requires verified OTP challenge)
app.post("/api/reset-password", rateLimitMiddleware("reset_pw", 5, 15 * 60 * 1000), async (req, res) => {
  try {
    const adminApp = getFirebaseAdmin();
    const { phone, newPassword, username, otp, challengeId } = req.body || {};

    if (!phone || !newPassword || !username || !otp || !challengeId) {
      return res.status(400).json({ error: "সকল তথ্য (ইউজারনেম, ফোন, ওটিপি কোড এবং নতুন পাসওয়ার্ড) প্রদান করুন।" });
    }
    const cleanNewPw = String(newPassword).trim();
    if (cleanNewPw.length < 6 || cleanNewPw.length > 128) {
      return res.status(400).json({ error: "নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।" });
    }

    const challenge = resetOtpChallenges.get(String(challengeId).trim());
    if (!challenge || Date.now() > challenge.expiresAt) {
      resetOtpChallenges.delete(String(challengeId).trim());
      return res.status(401).json({ error: "ভেরিফিকেশন কোডের মেয়াদ শেষ অথবা ভুল রিকোয়েস্ট।" });
    }

    if (challenge.attempts >= 5) {
      resetOtpChallenges.delete(challenge.challengeId);
      return res.status(429).json({ error: "অতিরিক্ত ভুল চেষ্টার কারণে কোডটি বাতিল হয়েছে।" });
    }

    const cleanPhoneDigits = String(phone).replace(/\D/g, "").replace(/^88/, "");
    const stdPhone = cleanPhoneDigits.length === 10 && cleanPhoneDigits.startsWith("1") ? "0" + cleanPhoneDigits : cleanPhoneDigits;
    const formattedPhone = `+880 ${stdPhone}`;
    const cleanUserLower = String(username).trim().toLowerCase();

    if (challenge.username.toLowerCase() !== cleanUserLower || challenge.phone !== formattedPhone) {
      challenge.attempts += 1;
      return res.status(401).json({ error: "ইউজারনেম অথবা ফোন নাম্বার মিলছে না।" });
    }

    const cleanOtp = String(otp).trim();
    const providedHmac = crypto.createHmac("sha256", SERVER_HMAC_SECRET).update(`${challenge.challengeId}:${cleanOtp}`).digest("hex");
    if (providedHmac.length !== challenge.otpHmac.length || !crypto.timingSafeEqual(Buffer.from(providedHmac, "utf8"), Buffer.from(challenge.otpHmac, "utf8"))) {
      challenge.attempts += 1;
      return res.status(401).json({ error: "ভুল ভেরিফিকেশন কোড! সঠিক ৬ ডিজিটের কোড দিন।" });
    }

    const userId = challenge.uid;
    resetOtpChallenges.delete(challenge.challengeId);

    if (RESERVED_USERNAMES.has(cleanUserLower) || cleanUserLower.includes("sadinmiya120")) {
      return res.status(403).json({ error: "Forbidden account action" });
    }

    let userEmail = "";
    if (adminApp) {
      const userRec = await adminApp.auth().getUser(userId);
      userEmail = userRec?.email || "";
      await adminApp.auth().updateUser(userId, { password: cleanNewPw });
      await adminApp.auth().revokeRefreshTokens(userId).catch(() => {});
    }

    const localStore = getLocalUsersStore();
    const userData = localStore[userId] || {};
    const pwHash = hashUserPassword(cleanNewPw);
    saveLocalUserStore(userId, { ...(userData || {}), passwordHash: pwHash });
    await safeFirestoreSet("users", userId, { updatedAt: new Date().toISOString() });

    return res.json({ success: true, message: "Password updated successfully!", email: userEmail || userData?.email || `${cleanUserLower}@sn777.com` });
  } catch (err: any) {
    console.error("Password reset error:", err?.message);
    return res.status(500).json({ error: "পাসওয়ার্ড পরিবর্তন করতে সমস্যা হচ্ছে। পরে আবার চেষ্টা করুন।" });
  }
});

// Update Username Endpoint (Authenticated owner or admin)
app.post("/api/update-username", requireAuth, async (req: any, res) => {
  try {
    const adminApp = getFirebaseAdmin();
    const { uid, newUsername } = req.body || {};

    if (!uid || !newUsername) {
      return res.status(400).json({ error: "Missing uid or newUsername" });
    }
    if (!isOwnedByAuth(req.auth, String(uid))) {
      return res.status(403).json({ error: "Forbidden" });
    }
    const cleanNew = String(newUsername).trim();
    if (RESERVED_USERNAMES.has(cleanNew.toLowerCase()) || !/^[A-Za-z0-9_]{3,20}$/.test(cleanNew)) {
      return res.status(400).json({ error: "ইউজারনেম ৩-২০ অক্ষরের হতে হবে এবং সংরক্ষিত নাম ব্যবহার করা যাবে না।" });
    }

    const newEmail = `${cleanNew.toLowerCase()}@sn777.com`;

    await adminApp.auth().updateUser(uid, {
      email: newEmail
    });

    res.json({ success: true, message: "Username (Auth email) updated successfully!" });
  } catch (err: any) {
    console.error("Username update error:", err?.message);
    res.status(500).json({ error: "ইউজারনেম আপডেট করতে ব্যর্থ হয়েছে: " + err.message });
  }
});


// --- Transaction & User Storage & Verification (In-memory write-behind cache + atomic async writes) ---

const TX_STORE_FILE = path.join(process.cwd(), "data", "transactions_store.json");
const USERS_STORE_FILE = path.join(process.cwd(), "data", "local_users_store.json");

const jsonStoreCache = new Map<string, any>();
const jsonStoreFlushTimers = new Map<string, ReturnType<typeof setTimeout>>();
const jsonStoreWriting = new Set<string>();
const jsonStorePendingWrite = new Set<string>();

function readJsonStoreCached<T>(filePath: string, fallback: T): T {
  if (jsonStoreCache.has(filePath)) {
    return jsonStoreCache.get(filePath) as T;
  }
  let data: T = fallback;
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (parsed !== null && parsed !== undefined) {
        data = parsed as T;
      }
    }
  } catch (e) {}
  jsonStoreCache.set(filePath, data);
  return data;
}

function setJsonStoreCached(filePath: string, data: any, delayMs: number = 200): void {
  jsonStoreCache.set(filePath, data);
  scheduleJsonStoreFlush(filePath, delayMs);
}

async function performAtomicJsonFlush(filePath: string): Promise<void> {
  if (jsonStoreWriting.has(filePath)) {
    jsonStorePendingWrite.add(filePath);
    return;
  }
  const data = jsonStoreCache.get(filePath);
  if (data === undefined) return;
  jsonStoreWriting.add(filePath);
  const tmpFile = `${filePath}.${process.pid}.tmp`;
  try {
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    const serialized = JSON.stringify(data);
    await fs.promises.writeFile(tmpFile, serialized, "utf8");
    await fs.promises.rename(tmpFile, filePath);
  } catch (e) {
    try { await fs.promises.unlink(tmpFile); } catch {}
    console.warn(`[JSON Store Flush Warning] ${path.basename(filePath)}:`, (e as any)?.message || e);
  } finally {
    jsonStoreWriting.delete(filePath);
    if (jsonStorePendingWrite.has(filePath)) {
      jsonStorePendingWrite.delete(filePath);
      scheduleJsonStoreFlush(filePath, 100);
    }
  }
}

function scheduleJsonStoreFlush(filePath: string, delayMs: number = 200): void {
  if (jsonStoreFlushTimers.has(filePath)) return;
  const timer = setTimeout(() => {
    jsonStoreFlushTimers.delete(filePath);
    performAtomicJsonFlush(filePath).catch(() => {});
  }, delayMs);
  if (typeof timer.unref === "function") timer.unref();
  jsonStoreFlushTimers.set(filePath, timer);
}

function flushAllJsonStoresSync(): void {
  for (const [filePath, timer] of jsonStoreFlushTimers.entries()) {
    clearTimeout(timer);
    jsonStoreFlushTimers.delete(filePath);
    const data = jsonStoreCache.get(filePath);
    if (data === undefined) continue;
    const tmpFile = `${filePath}.${process.pid}.sync.tmp`;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(tmpFile, JSON.stringify(data), "utf8");
      fs.renameSync(tmpFile, filePath);
    } catch {
      try { fs.unlinkSync(tmpFile); } catch {}
    }
  }
}

process.once("SIGTERM", () => { flushAllJsonStoresSync(); });
process.once("SIGINT", () => { flushAllJsonStoresSync(); });
process.once("beforeExit", () => { flushAllJsonStoresSync(); });

function getLocalUsersStore(): Record<string, any> {
  const val = readJsonStoreCached<Record<string, any>>(USERS_STORE_FILE, {});
  return (val && typeof val === "object" && !Array.isArray(val)) ? val : {};
}

function parseBalNum(v: any): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/[^0-9.-]/g, ""));
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

function getDocBalanceTs(doc: any): number {
  if (!doc || typeof doc !== "object") return 0;
  return Math.max(
    Date.parse(String(doc.balanceUpdatedAt || "")) || 0,
    Date.parse(String(doc.lastGameActivity || "")) || 0,
    Number(doc.lastNexusTxAt || 0)
  );
}

function saveLocalUserStore(uid: string, profile: any) {
  try {
    if (!uid) return;
    const store = getLocalUsersStore();
    const uidLower = uid.toLowerCase();
    const existing = store[uid] || store[uidLower] || {};
    const exBal = parseBalNum(existing.balance);
    const inBal = parseBalNum(profile.balance);
    const isForced = profile._forceBalance === true;
    const nowIso = new Date().toISOString();
    let safeBalance = existing.balance;
    let balChanged = false;
    if (isForced && inBal !== null) {
      safeBalance = inBal.toFixed(2);
      balChanged = exBal === null || Math.abs(inBal - exBal) >= 0.005;
    } else if (exBal === null && inBal !== null) {
      // Only seed initial balance when no existing local balance is recorded;
      // non-forced profile saves must NEVER resurrect or overwrite an existing balance.
      safeBalance = inBal.toFixed(2);
      balChanged = true;
    }
    const cleanProfile = { ...profile };
    delete cleanProfile._forceBalance;
    delete cleanProfile.password;
    const updated: Record<string, any> = {
      ...existing,
      ...cleanProfile,
      ...(safeBalance !== undefined ? { balance: safeBalance } : {}),
      ...(isForced && safeBalance !== undefined ? { balanceUpdatedAt: cleanProfile.balanceUpdatedAt || nowIso } : {}),
      uid,
      id: uid,
      updatedAt: (isForced || balChanged || cleanProfile.updatedAt) ? (cleanProfile.updatedAt || nowIso) : (existing.updatedAt || nowIso)
    };
    delete updated.password;
    store[uid] = updated;
    if (isForced || store[uidLower]) {
      store[uidLower] = updated;
    }
    if (updated.username && updated.username !== "User" && updated.username !== "ব্যবহারকারী") {
      store[String(updated.username).toLowerCase()] = updated;
    }
    if (isForced && safeBalance !== undefined) {
      const unameLower = updated.username && updated.username !== "User" && updated.username !== "ব্যবহারকারী"
        ? String(updated.username).toLowerCase()
        : "";
      for (const [k, v] of Object.entries<any>(store)) {
        if (!v || typeof v !== "object") continue;
        if (v.uid === uid || v.id === uid || k.toLowerCase() === uidLower || (unameLower && v.username && String(v.username).toLowerCase() === unameLower)) {
          store[k] = { ...v, ...updated, balance: safeBalance };
        }
      }
      const trackByUid = onlineUsersTracker.get(uid) || onlineUsersTracker.get(uidLower);
      if (trackByUid) {
        trackByUid.balance = safeBalance;
        onlineUsersTracker.set(uid, trackByUid);
      } else if (unameLower) {
        for (const [tk, tv] of onlineUsersTracker.entries()) {
          if (tv?.username && String(tv.username).toLowerCase() === unameLower) {
            tv.balance = safeBalance;
            onlineUsersTracker.set(tk, tv);
          }
        }
      }
      for (const cu of cachedUsersList) {
        if (cu.id === uid || cu.uid === uid || (unameLower && cu.username && String(cu.username).toLowerCase() === unameLower)) {
          cu.balance = safeBalance;
        }
      }
    }
    setJsonStoreCached(USERS_STORE_FILE, store, isForced ? 50 : 250);
  } catch (e) {
    console.warn("Failed to save local user store:", e);
  }
}

function getLocalUserBalanceExact(uidOrUsername: string): number | null {
  if (!uidOrUsername) return null;
  const store = getLocalUsersStore();
  const key = uidOrUsername.toLowerCase();
  let user = store[uidOrUsername] || store[key];
  if (!user) {
    for (const v of Object.values<any>(store)) {
      if (v && (v.uid === uidOrUsername || v.id === uidOrUsername || (v.username && String(v.username).toLowerCase() === key))) {
        user = v;
        break;
      }
    }
  }
  const userBal = parseBalNum(user?.balance);
  if (user && userBal !== null && (Number(user.lastNexusTxAt || 0) > 0 || Boolean(user.updatedAt))) {
    return userBal;
  }
  const track = onlineUsersTracker.get(uidOrUsername) || Array.from(onlineUsersTracker.values()).find(t => t.username && t.username.toLowerCase() === key);
  const trackBal = parseBalNum(track?.balance);
  const cached = cachedUsersList.find(u => u.id === uidOrUsername || u.uid === uidOrUsername || (u.username && u.username.toLowerCase() === key));
  const cachedBal = parseBalNum(cached?.balance);

  if (user && userBal !== null) return userBal;
  const candidates = [trackBal, cachedBal].filter((n): n is number => n !== null);
  if (candidates.length === 0) return null;
  return Math.max(...candidates);
}

function getLocalUserBalance(uidOrUsername: string): number {
  const exact = getLocalUserBalanceExact(uidOrUsername);
  return exact !== null ? exact : 0;
}

function recalculateUserDepositStats(uid: string): { totalDeposited: number, approvedDepositsCount: number } {
  if (!uid) return { totalDeposited: 0, approvedDepositsCount: 0 };
  const store = getLocalUsersStore();
  const userKey = uid.toLowerCase();
  const localUser = store[uid] || store[userKey];
  const username = localUser?.username || "";

  const localList = getLocalTransactions();
  const approvedDeposits = localList.filter((t: any) =>
    (t.uid === uid || (username && t.username?.toLowerCase() === username.toLowerCase())) &&
    t.type === "deposit" &&
    (t.status === "approved" || t.credited === true) &&
    t.status !== "cancelled" && t.status !== "rejected" && !t.cancelled
  );

  let totalDep = 0;
  let count = 0;
  approvedDeposits.forEach((t: any) => {
    totalDep += Number(t.amount || t.finalCredit || 0);
    count++;
  });

  if (localUser) {
    localUser.totalDeposited = totalDep;
    localUser.approvedDepositsCount = count;
    store[uid] = localUser;
    if (username) store[username.toLowerCase()] = localUser;
    setJsonStoreCached(USERS_STORE_FILE, store, 250);
  }

  return { totalDeposited: totalDep, approvedDepositsCount: count };
}

const BALANCE_AUDIT_FILE = path.join(process.cwd(), "data", "balance_audit_log.json");

function getBalanceAuditLog(): any[] {
  const parsed = readJsonStoreCached<any[]>(BALANCE_AUDIT_FILE, []);
  return Array.isArray(parsed) ? parsed : [];
}

function recordBalanceAudit(uid: string, username: string, oldBalance: number, newBalance: number, reason: string, source: string = "system") {
  try {
    if (!uid || isGenericUid(uid)) return;
    if (Math.abs(newBalance - oldBalance) < 0.009) return;
    const list = getBalanceAuditLog();
    list.unshift({
      id: `bal_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      uid,
      username: username || uid,
      oldBalance: Number(oldBalance.toFixed(2)),
      newBalance: Number(newBalance.toFixed(2)),
      delta: Number((newBalance - oldBalance).toFixed(2)),
      reason,
      source,
      timestamp: new Date().toISOString()
    });
    if (list.length > 2000) list.length = 2000;
    setJsonStoreCached(BALANCE_AUDIT_FILE, list, 500);
  } catch (e) {}
}

function mirrorUsersArrayToLocal(users: any[]) {
  if (!Array.isArray(users) || users.length === 0) return;
  try {
    const store = getLocalUsersStore();
    let changed = false;
    for (const u of users) {
      if (!u || typeof u !== "object") continue;
      const uId = String(u.uid || u.id || "").trim();
      if (!uId || isGenericUid(uId)) continue;
      const ex = store[uId] || store[uId.toLowerCase()];
      const exBal = parseBalNum(ex?.balance);
      const fsBal = parseBalNum(u.balance);
      const exTs = ex?.updatedAt ? new Date(ex.updatedAt).getTime() : 0;
      const fsTs = u.updatedAt ? new Date(u.updatedAt).getTime() : 0;
      const exBalTs = getDocBalanceTs(ex);
      const fsBalTs = getDocBalanceTs(u);

      let chosenBal = fsBal;
      if (exBal !== null) {
        if (fsBal === null) {
          chosenBal = exBal;
        } else if (exBalTs > fsBalTs) {
          chosenBal = exBal;
        } else if (fsBalTs === 0 && exBalTs === 0 && exTs >= fsTs) {
          chosenBal = exBal;
        }
      }

      const shouldMerge = !ex || fsTs > exTs || (chosenBal !== null && (exBal === null || Math.abs(chosenBal - exBal) >= 0.005));
      if (shouldMerge) {
        const mergedBalTs = Math.max(exBalTs, fsBalTs);
        const merged: Record<string, any> = {
          ...(u || {}),
          ...(ex || {}),
          ...(fsTs > exTs ? u : {}),
          uid: uId,
          id: uId,
          ...(chosenBal !== null ? { balance: chosenBal.toFixed(2) } : {}),
          ...(mergedBalTs > 0 ? { balanceUpdatedAt: new Date(mergedBalTs).toISOString(), lastNexusTxAt: mergedBalTs } : {}),
          updatedAt: new Date(Math.max(exTs || 0, fsTs || 0)).toISOString()
        };
        delete merged.password;
        store[uId] = merged;
        if (merged.username && merged.username !== "User" && merged.username !== "ব্যবহারকারী") {
          store[String(merged.username).toLowerCase()] = merged;
        }
        changed = true;
      }
    }
    if (changed) {
      setJsonStoreCached(USERS_STORE_FILE, store, 300);
    }
  } catch (e) {}
}

async function mirrorFirestoreUsersToLocal(limitCount: number = 500): Promise<number> {
  if (Date.now() < firestoreQuotaExceededUntil) return 0;
  const db = getFirestoreDb();
  if (!db) return 0;
  try {
    const snap = await Promise.race([
      db.collection("users").limit(limitCount).get(),
      new Promise<any>((_, reject) => setTimeout(() => reject(new Error("firestore timeout")), 5000))
    ]);
    if (snap && snap.docs) {
      const list = snap.docs.map((d: any) => ({ id: d.id, uid: d.id, ...d.data() }));
      mirrorUsersArrayToLocal(list);
      if (cachedUsersList.length === 0) {
        cachedUsersList = list;
        lastUsersFetch = Date.now();
      }
      return list.length;
    }
  } catch (err: any) {
    if (isFirestoreQuotaError(err)) markFirestoreQuotaBlocked(err);
  }
  return 0;
}

function updateLocalUserBalance(uidOrUsername: string, newBalance: string | number, amountAdded?: number, forceSet: boolean = false, auditReason?: string): any {
  if (!uidOrUsername) return null;
  const numBal = parseBalNum(newBalance);
  if (numBal === null) return null;

  const store = getLocalUsersStore();
  const userKey = uidOrUsername.toLowerCase();
  const existing = store[uidOrUsername] || store[userKey] || { uid: uidOrUsername, username: uidOrUsername, balance: "0.00" };
  const prevBal = parseBalNum(existing.balance) ?? 0;

  let finalNum = forceSet ? numBal : Math.max(prevBal, numBal);
  if (!forceSet && amountAdded && amountAdded > 0 && prevBal > 0) {
    finalNum = Math.max(finalNum, prevBal + amountAdded);
  }
  const strBal = finalNum.toFixed(2);
  const nowIso = new Date().toISOString();

  existing.balance = strBal;
  existing.userBalance = strBal;
  existing.mainBalance = strBal;
  existing.updatedAt = nowIso;
  if (forceSet || Math.abs(finalNum - prevBal) >= 0.005) {
    existing.balanceUpdatedAt = nowIso;
    existing.lastNexusTxAt = Math.max(Number(existing.lastNexusTxAt || 0), Date.now());
  }
  if (amountAdded && amountAdded > 0) {
    const stats = recalculateUserDepositStats(existing.uid || uidOrUsername);
    existing.totalDeposited = stats.totalDeposited;
    existing.approvedDepositsCount = stats.approvedDepositsCount;
  }

  const realUid = existing.uid || existing.id || uidOrUsername;
  const unameLower = existing.username && existing.username !== "User" && existing.username !== "ব্যবহারকারী"
    ? String(existing.username).toLowerCase()
    : "";

  if (auditReason && Math.abs(finalNum - prevBal) >= 0.01) {
    recordBalanceAudit(String(realUid), String(existing.username || realUid), prevBal, finalNum, auditReason, "local_balance");
  }

  store[realUid] = existing;
  if (unameLower) {
    store[unameLower] = existing;
  }
  for (const [k, v] of Object.entries<any>(store)) {
    if (!v || typeof v !== "object") continue;
    const matchUid = v.uid === realUid || v.id === realUid;
    const matchUname = unameLower && v.username && String(v.username).toLowerCase() === unameLower;
    if (matchUid || matchUname || k.toLowerCase() === userKey) {
      store[k] = { ...v, ...existing, balance: strBal, updatedAt: existing.updatedAt };
    }
  }

  setJsonStoreCached(USERS_STORE_FILE, store, forceSet ? 50 : 200);

  // Sync in-memory trackers
  const track = onlineUsersTracker.get(realUid) || onlineUsersTracker.get(uidOrUsername);
  if (track) {
    track.balance = strBal;
    onlineUsersTracker.set(realUid, track);
  }
  const cached = cachedUsersList.find(u => u.id === realUid || u.uid === realUid || u.username?.toLowerCase() === userKey);
  if (cached) {
    cached.balance = strBal;
  }

  return existing;
}

function getLocalTransactions(): any[] {
  const val = readJsonStoreCached<any[]>(TX_STORE_FILE, []);
  return Array.isArray(val) ? val : [];
}

function 
    saveLocalTransaction(tx: any) {
  try {
    const list = getLocalTransactions();
    // Sanitize any ProPay- prefix
    if (tx.transactionId && String(tx.transactionId).startsWith("ProPay-")) {
      tx.transactionId = String(tx.transactionId).replace(/^ProPay-/i, "");
    }
    if (tx.order_no && String(tx.order_no).startsWith("ProPay-")) {
      tx.order_no = String(tx.order_no).replace(/^ProPay-/i, "");
    }
    if (tx.id && String(tx.id).startsWith("ProPay-")) {
      tx.id = String(tx.id).replace(/^ProPay-/i, "");
    }
    const docKey = tx.id || tx.order_no || tx.depositNo || tx.withdrawNo || (tx.timestamp + "_" + tx.amount);
    const idx = list.findIndex((item: any) => {
      const k = item.id || item.order_no || item.depositNo || item.withdrawNo || (item.timestamp + "_" + item.amount);
      return k === docKey || (tx.order_no && item.order_no === tx.order_no) || (tx.id && item.id === tx.id);
    });
    if (idx >= 0) {
      const existing = list[idx];
      const isApproved = existing.status === "approved" || existing.status === "success" || existing.status === 1 || existing.credited === true ||
                         tx.status === "approved" || tx.status === "success" || tx.status === 1 || tx.credited === true;
      const isRejected = !isApproved && (existing.status === "rejected" || existing.status === "cancelled" || existing.status === "failed" || existing.status === 2 ||
                         tx.status === "rejected" || tx.status === "cancelled" || tx.status === "failed" || tx.status === 2);
      
      let finalTxId = tx.transactionId;
      if (!finalTxId || String(finalTxId).startsWith("ORD") || String(finalTxId) === String(tx.order_no)) {
        if (existing.transactionId && !String(existing.transactionId).startsWith("ORD") && String(existing.transactionId) !== String(existing.order_no)) {
          finalTxId = existing.transactionId;
        }
      }

      const isWithdrawRec = existing.type === "withdraw" || tx.type === "withdraw" || Boolean(existing.withdrawNo || tx.withdrawNo);
      list[idx] = {
        ...existing,
        ...tx,
        transactionId: finalTxId,
        trxSubmitted: Boolean(tx.trxSubmitted || existing.trxSubmitted || (finalTxId && !String(finalTxId).startsWith("ORD") && String(finalTxId).length >= 6)),
        status: isApproved ? "approved" : (isRejected ? (isWithdrawRec ? "rejected" : "cancelled") : (tx.status || existing.status || "pending")),
        credited: isApproved ? true : (tx.credited || existing.credited || false),
        createdAt: existing.createdAt || tx.createdAt || existing.timestamp || tx.timestamp,
        timestamp: existing.timestamp || tx.timestamp || existing.createdAt || tx.createdAt,
        updatedAt: new Date().toISOString()
      };
    } else {
      const initialTxId = tx.transactionId;
      const hasRealTrx = Boolean(initialTxId && !String(initialTxId).startsWith("ORD") && String(initialTxId).length >= 6);
      const creationIso = tx.createdAt || tx.timestamp || (function() {
        const m = String(tx.id || tx.order_no || "").match(/ORD(\d{10,14})/i);
        return m ? new Date(parseInt(m[1], 10)).toISOString() : new Date().toISOString();
      })();
      list.unshift({
        ...tx,
        trxSubmitted: Boolean(tx.trxSubmitted || hasRealTrx),
        createdAt: creationIso,
        timestamp: tx.timestamp || creationIso
      });
    }
    if (list.length > 1000) list.length = 1000;
    setJsonStoreCached(TX_STORE_FILE, list, 150);
  } catch (e) {
    console.warn("Failed to save local transaction:", e);
  }
}

async function fixUnknownUsernamesInDb() {
  try {
    const localList = getLocalTransactions();
    let updatedLocal = false;
    for (const tx of localList) {
      if (!tx.username || tx.username === "unknown") {
        const fallbackName = tx.uid && tx.uid !== "unknown" ? tx.uid : "User";
        tx.username = fallbackName;
        updatedLocal = true;
      }
    }
    if (updatedLocal) {
      setJsonStoreCached(TX_STORE_FILE, localList, 250);
    }

    
      const adminApp = getFirebaseAdmin();
    if (!adminApp) return;
    const db = adminApp.firestore();

    const depSnap = await db.collection("deposits").where("username", "==", "unknown").limit(10).get();
    for (const dDoc of depSnap.docs) {
      const dData = dDoc.data();
      const uName = dData.uid && dData.uid !== "unknown" ? dData.uid : "User";
      await dDoc.ref.update({ username: uName }).catch(() => {});
    }
  } catch (err: any) {
    if (err?.code === 8 || err?.message?.includes("Quota exceeded")) {
      // Gracefully handle Firestore quota limit without spamming error logs
      return;
    }
    console.warn("fixUnknownUsernamesInDb status:", err?.message || err);
  }
}

setTimeout(() => {
  fixUnknownUsernamesInDb();
}, 3000);


// Endpoint to record transaction persistently
app.post("/api/record-transaction", requireAuth, async (req: any, res) => {
  try {
    let tx = req.body;
    if (typeof tx === "string") {
      try {
        tx = JSON.parse(tx);
      } catch (e) {}
    }
    if (!tx || (!tx.uid && !req.auth?.uid)) {
      return res.status(400).json({ error: "Missing tx data or uid" });
    }

    let safeTx = { ...tx };
    const requestedUid = String(safeTx.uid || req.auth.uid).trim();
    if (!isOwnedByAuth(req.auth, requestedUid)) {
      return res.status(403).json({ error: "Forbidden" });
    }
    safeTx.uid = req.auth.isAdmin ? requestedUid : req.auth.uid;

    if (safeTx.transactionId) {
      safeTx.transactionId = String(safeTx.transactionId).replace(/^ProPay-/i, "");
    }
    if (safeTx.order_no) {
      safeTx.order_no = String(safeTx.order_no).replace(/^ProPay-/i, "");
    }
    if (safeTx.id) {
      safeTx.id = String(safeTx.id).replace(/^ProPay-/i, "");
    }
    const docId = safeTx.id || safeTx.order_no || safeTx.depositNo || safeTx.withdrawNo || ("tx_" + Date.now());
    safeTx.id = String(docId);
    safeTx.order_no = safeTx.order_no || String(docId);
    safeTx.transactionId = safeTx.transactionId || safeTx.order_no || String(docId);
    safeTx.timestamp = safeTx.timestamp || safeTx.createdAt || new Date().toISOString();
    safeTx.createdAt = safeTx.createdAt || safeTx.timestamp;
    safeTx.amount = Number(safeTx.amount || 0);
    if (!Number.isFinite(safeTx.amount) || safeTx.amount <= 0 || safeTx.amount > 1000000) {
      return res.status(400).json({ error: "Invalid transaction amount" });
    }
    const bonusRes = getDepositFinalCredit(safeTx.amount, safeTx.bonusOption);
    safeTx.finalCredit = safeTx.type === "deposit" ? bonusRes.finalCredit : safeTx.amount;
    if (!safeTx.username || safeTx.username === "User") {
      safeTx.username = tx.username || tx.name || safeTx.uid || "User";
    }

    if (safeTx.type === "deposit" && (safeTx.order_no || safeTx.id)) {
      const orderKey = String(safeTx.order_no || safeTx.id);
      paymentOrdersCache.set(orderKey, {
        uid: safeTx.uid,
        username: safeTx.username || safeTx.uid,
        phone: safeTx.phone || safeTx.userPhone || "",
        amount: safeTx.amount || 0,
        time: Date.now()
      });
    }

    // Security check: Client cannot arbitrarily mark deposits as "approved"
    if (safeTx.type === "deposit") {
      const localList = getLocalTransactions();
      const existing = localList.find((item: any) => (item.id === docId || item.order_no === docId));
      const reqStatus = String(safeTx.status || "").toLowerCase();
      if (reqStatus === "cancelled" || reqStatus === "rejected" || reqStatus === "failed") {
        safeTx.status = "cancelled";
        safeTx.cancelled = true;
      } else if (existing && existing.status === "approved") {
        safeTx.status = "approved";
        safeTx.credited = true;
      } else {
        safeTx.status = "pending";
        // Check if verified SMS already arrived in verified_sms_pool
        if (safeTx.transactionId) {
          const candidateTrxId = String(safeTx.transactionId).toUpperCase().trim();
          const matchedSms = findMatchingSmsInPool(candidateTrxId, safeTx.amount);
          if (matchedSms && !matchedSms.claimed) {
            console.log(`[RECORD-TRANSACTION] Matched verified SMS in pool for ${candidateTrxId}! Auto-approving immediately!`);
            safeTx.status = "approved";
            safeTx.credited = true;
            safeTx.amount = matchedSms.amount || safeTx.amount;
            safeTx.finalCredit = safeTx.finalCredit || safeTx.amount;
            claimPoolSms(candidateTrxId, String(docId), safeTx.uid);
            await approveAndCreditDeposit(String(docId), matchedSms.amount || safeTx.amount, safeTx.uid);
          }
        }
      }
    }

    saveLocalTransaction(safeTx);
    console.log(`[RECORD-TRANSACTION SAVED] type=${safeTx.type} id=${safeTx.id} amount=${safeTx.amount} user=${safeTx.username} status=${safeTx.status}`);

    // Asynchronously sync to Firestore (or queue automatically if quota exceeded)
    (async () => {
      try {
        if (safeTx.type === "deposit") {
          await safeFirestoreSet("deposits", String(docId), safeTx);
        } else if (safeTx.type === "withdraw") {
          await safeFirestoreSet("withdrawals", String(docId), safeTx);
        }
        await safeFirestoreSet("transactions", String(docId), safeTx);
      } catch (fbErr: any) {}
    })();

    return res.json({ success: true, status: safeTx.status, id: docId });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Dedicated endpoint to record submitted user transaction ID immediately
app.post("/api/submit-trxid", requireAuth, async (req: any, res) => {
  try {
    const { order_no, transactionId, senderNumber, uid, username, amount, method } = req.body || {};
    const cleanOrderNo = String(order_no || "").replace(/^ProPay-/i, "").trim();
    const cleanTrxId = String(transactionId || "").replace(/^ProPay-/i, "").trim().toUpperCase();
    if (!cleanOrderNo || !cleanTrxId || !/^[A-Za-z0-9_-]{8,40}$/.test(cleanTrxId)) {
      return res.status(400).json({ success: false, error: "Invalid order_no or transactionId" });
    }

    const ownerUid = req.auth.isAdmin && uid ? String(uid).trim() : req.auth.uid;
    const localList = getLocalTransactions();
    const dupApproved = localList.find((item: any) =>
      String(item.id) !== cleanOrderNo && String(item.order_no) !== cleanOrderNo &&
      String(item.transactionId || "").toUpperCase() === cleanTrxId &&
      (item.status === "approved" || item.status === "success" || item.credited === true)
    );
    if (dupApproved) {
      return res.status(400).json({ success: false, error: "এই ট্রানজ্যাকশন আইডিটি ইতিমধ্যে ব্যবহার করা হয়েছে!" });
    }

    const idx = localList.findIndex((item: any) => (
      item.id === cleanOrderNo || item.order_no === cleanOrderNo || item.depositNo === cleanOrderNo
    ));

    const existing = idx >= 0 ? localList[idx] : {};
    if (existing.uid && !isOwnedByAuth(req.auth, String(existing.uid))) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }
    const nowIso = new Date().toISOString();
    const numericAmt = Math.max(0, Number(existing.amount || amount || 0));
    const bonusRes = getDepositFinalCredit(numericAmt, existing.bonusOption);
    const updatedDep = {
      ...existing,
      id: cleanOrderNo,
      order_no: cleanOrderNo,
      depositNo: cleanOrderNo,
      orderId: cleanOrderNo,
      serialNo: cleanOrderNo,
      type: "deposit",
      transactionId: cleanTrxId,
      trxSubmitted: true,
      senderNumber: senderNumber || existing.senderNumber || "Manual",
      uid: existing.uid || ownerUid,
      username: username || existing.username || "User",
      amount: numericAmt,
      finalCredit: bonusRes.finalCredit || numericAmt,
      method: method || existing.method || "bkash",
      status: (existing.status === "approved" || existing.status === "success") ? "approved" : "pending",
      submittedAt: nowIso,
      updatedAt: nowIso
    };

    saveLocalTransaction(updatedDep);
    console.log(`[SUBMIT-TRXID] Order ${cleanOrderNo} updated with TrxID: ${cleanTrxId} for user ${updatedDep.username}`);

    // Update Firestore deposits & transactions collections immediately (or queue during quota limits)
    Promise.allSettled([
      safeFirestoreSet("deposits", cleanOrderNo, updatedDep),
      safeFirestoreSet("transactions", cleanOrderNo, updatedDep)
    ]).catch(() => {});

    return res.json({ success: true, order_no: cleanOrderNo, transactionId: cleanTrxId, deposit: updatedDep });
  } catch (err: any) {
    console.error("[SUBMIT-TRXID ERROR]:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Endpoint to cancel a transaction immediately across local store and database
app.post("/api/cancel-transaction", requireAuth, async (req: any, res) => {
  try {
    const { order_no, id, uid } = req.body || {};
    const targetId = String(order_no || id || "").replace(/^ProPay-/i, "").trim();
    if (!targetId) {
      return res.status(400).json({ error: "Missing order_no or id" });
    }

    // 1. Update in local storage
    const localList = getLocalTransactions();
    let modified = false;
    let foundOwnerUid = "";
    for (const tx of localList) {
      const txId = String(tx.id || tx.order_no || tx.transactionId || "").replace(/^ProPay-/i, "");
      if (txId === targetId || tx.id === targetId || tx.order_no === targetId) {
        if (tx.uid && !isOwnedByAuth(req.auth, String(tx.uid))) {
          return res.status(403).json({ error: "Forbidden" });
        }
        foundOwnerUid = String(tx.uid || foundOwnerUid || "");
        if (tx.status !== "approved" && tx.status !== "success" && tx.credited !== true) {
          tx.status = "cancelled";
          tx.cancelled = true;
          tx.updatedAt = new Date().toISOString();
          modified = true;
        }
      }
    }
    if (modified) {
      try { fs.writeFileSync(TX_STORE_FILE, JSON.stringify(localList, null, 2), "utf8"); } catch {}
    }

    // 2. Recalculate deposit stats so cancelled deposit is excluded from totalDeposited
    const targetUid = req.auth.isAdmin ? (uid || foundOwnerUid || "") : req.auth.uid;
    let stats = { totalDeposited: 0, approvedDepositsCount: 0 };
    if (targetUid) {
      stats = recalculateUserDepositStats(targetUid);
    }

    // 3. Update Firestore (or queue automatically if quota exceeded)
    (async () => {
      try {
        const cancelPayload = { status: "cancelled", cancelled: true, updatedAt: new Date().toISOString() };
        const userStatsPayload = { totalDeposited: stats.totalDeposited, approvedDepositsCount: stats.approvedDepositsCount, updatedAt: new Date().toISOString() };
        await Promise.allSettled([
          safeFirestoreSet("deposits", targetId, cancelPayload),
          safeFirestoreSet("transactions", targetId, cancelPayload),
          targetUid ? safeFirestoreSet("users", targetUid, userStatsPayload) : Promise.resolve(false),
          targetUid ? safeFirestoreSet(`users/${targetUid}/history`, targetId, cancelPayload) : Promise.resolve(false)
        ]);
      } catch (fbErr: any) {}
    })();

    return res.json({ success: true, status: "cancelled", id: targetId });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Endpoint to fetch all deposits for Admin Panel fallback

// Endpoint to fetch all withdrawals for Admin Panel fallback
app.get("/api/admin/all-withdrawals", requireAdmin, async (req, res) => {
  try {
    const localList = getLocalTransactions().filter((tx: any) => tx.type === "withdraw" || tx.withdrawNo || (tx.order_no && String(tx.order_no).startsWith("WTH")));
    let firestoreList: any[] = [];
    try {
      const adminApp = getFirebaseAdmin();
      if (adminApp) {
        firestoreList = await getFirestoreWithdrawalsSafe(adminApp);
      }
    } catch (fbErr: any) {}

    const map = new Map<string, any>();
    for (const item of [...firestoreList, ...localList]) {
      const key = String(item.id || item.withdrawNo || item.order_no).replace(/^ProPay-/i, "");
      const existing = map.get(key);
      if (!existing) {
        map.set(key, { ...item, id: key });
      } else {
        const isApproved = existing.status === "approved" || existing.status === "success" || existing.status === 1 || item.status === "approved" || item.status === "success" || item.status === 1;
        const isRejected = !isApproved && (existing.status === "rejected" || existing.status === "cancelled" || existing.status === 2 || item.status === "rejected" || item.status === "cancelled" || item.status === 2);
        map.set(key, {
          ...existing,
          ...item,
          id: key,
          status: isApproved ? "approved" : (isRejected ? "rejected" : (item.status || existing.status || "pending"))
        });
      }
    }
    const merged = Array.from(map.values()).sort((a, b) => {
      const timeA = new Date(a.timestamp || a.createdAt || 0).getTime();
      const timeB = new Date(b.timestamp || b.createdAt || 0).getTime();
      return timeB - timeA;
    });
    return res.json({ withdrawals: merged });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.get("/api/admin/all-deposits", requireAdmin, async (req, res) => {
  try {
    const localList = getLocalTransactions().filter((tx: any) => tx.type === "deposit" || (!tx.type && !tx.withdrawNo) || tx.depositNo || tx.gateway || (tx.order_no && !tx.withdrawNo));
    let firestoreList: any[] = [];
    try {
      const adminApp = getFirebaseAdmin();
      if (adminApp) {
        firestoreList = await getFirestoreDepositsSafe(adminApp);
      }
    } catch (e) {}

    const map = new Map<string, any>();
    for (const item of [...firestoreList, ...localList]) {
      const orderNo = item.order_no || item.id || item.depositNo || item.serialNo || item.doc_id;
      if (!orderNo) continue;
      if (
        String(item.username || "").toLowerCase() === "sohel168" ||
        String(orderNo).includes("1791043130093") ||
        String(orderNo).includes("1791048421264")
      ) {
        continue;
      }
      const key = String(orderNo).replace(/^ProPay-/i, "");
      const existing = map.get(key) || {};

      let realTxId = "";
      const itemTxId = String(item.transactionId || "").replace(/^ProPay-/i, "").trim();
      const exTxId = String(existing.transactionId || "").replace(/^ProPay-/i, "").trim();

      if (itemTxId && !itemTxId.startsWith("ORD") && itemTxId !== key) {
        realTxId = itemTxId;
      } else if (exTxId && !exTxId.startsWith("ORD") && exTxId !== key) {
        realTxId = exTxId;
      }

      const isTrxSubmitted = Boolean(
        item.trxSubmitted || existing.trxSubmitted || (realTxId && realTxId.length >= 6)
      );

      const isApproved = item.status === "approved" || existing.status === "approved" || item.status === "success" || existing.status === "success" || Boolean(item.credited || existing.credited || item.balanceCredited || existing.balanceCredited);
      const isRejected = !isApproved && (item.status === "rejected" || existing.status === "rejected" || item.status === "cancelled" || existing.status === "cancelled");
      const finalStatus = isApproved ? "approved" : (isRejected ? "cancelled" : (item.status || existing.status || "pending"));

      map.set(key, {
        ...existing,
        ...item,
        status: finalStatus,
        credited: isApproved,
        balanceCredited: isApproved,
        id: key,
        order_no: key,
        orderId: key,
        depositNo: key,
        serialNo: key,
        transactionId: realTxId || (itemTxId || exTxId || ""),
        trxSubmitted: isTrxSubmitted
      });
    }

    const deposits = Array.from(map.values()).sort((a: any, b: any) => {
      const ta = new Date(a.submittedAt || a.timestamp || a.createdAt || 0).getTime();
      const tb = new Date(b.submittedAt || b.timestamp || b.createdAt || 0).getTime();
      return tb - ta;
    });
    return res.json({ success: true, deposits });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Live User Presence tracking (instant SSE push + 45s TTL)
const PRESENCE_TTL_MS = 45000;
interface UserPresenceRecord {
  uid: string;
  username: string;
  lastActiveTime: number;
  isOnline: boolean;
  deviceId?: string;
  deviceInfo?: string;
  phone?: string;
  balance?: string | number;
}
const onlineUsersTracker = new Map<string, UserPresenceRecord>();
const adminPresenceClients = new Set<express.Response>();

function getOnlineUsersCount(): number {
  const now = Date.now();
  let count = 0;
  for (const [uid, user] of onlineUsersTracker.entries()) {
    if (user.isOnline === true && now - user.lastActiveTime < PRESENCE_TTL_MS) {
      count++;
    } else if (now - user.lastActiveTime >= 600000) {
      onlineUsersTracker.delete(uid);
    }
  }
  return count;
}

function broadcastPresenceEvent(payload: any) {
  if (adminPresenceClients.size === 0) return;
  const line = `data: ${JSON.stringify(payload)}\n\n`;
  for (const client of Array.from(adminPresenceClients)) {
    try {
      client.write(line);
    } catch (e) {
      adminPresenceClients.delete(client);
    }
  }
}

setInterval(() => {
  const now = Date.now();
  const wentOffline: UserPresenceRecord[] = [];
  for (const [uid, user] of onlineUsersTracker.entries()) {
    if (user.isOnline === true && now - user.lastActiveTime >= PRESENCE_TTL_MS) {
      user.isOnline = false;
      onlineUsersTracker.set(uid, user);
      const cached = cachedUsersList.find((u) => u.id === uid || u.uid === uid);
      if (cached) cached.isOnline = false;
      wentOffline.push({ ...user });
    } else if (now - user.lastActiveTime >= 600000) {
      onlineUsersTracker.delete(uid);
    }
  }
  if (wentOffline.length > 0) {
    const count = getOnlineUsersCount();
    for (const rec of wentOffline) {
      broadcastPresenceEvent({
        type: "presence",
        user: { ...rec, id: rec.uid, uid: rec.uid, isOnline: false },
        onlineCount: count,
        ts: now
      });
    }
  }
}, 10000);

app.get("/api/admin/presence-stream", requireAdmin, (req, res) => {
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof (res as any).flushHeaders === "function") {
    (res as any).flushHeaders();
  }

  adminPresenceClients.add(res);
  const now = Date.now();
  const initialSnapshot = Array.from(onlineUsersTracker.entries()).map(([uid, rec]) => ({
    ...rec,
    id: uid,
    uid,
    isOnline: Boolean(rec.isOnline === true && now - rec.lastActiveTime < PRESENCE_TTL_MS)
  }));
  try {
    res.write(`data: ${JSON.stringify({ type: "snapshot", users: initialSnapshot, onlineCount: getOnlineUsersCount(), ts: now })}\n\n`);
  } catch (e) {}

  const pingTimer = setInterval(() => {
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch (e) {
      clearInterval(pingTimer);
      adminPresenceClients.delete(res);
    }
  }, 15000);

  req.on("close", () => {
    clearInterval(pingTimer);
    adminPresenceClients.delete(res);
  });
});

// Secure & resilient server-side registration endpoint
app.post("/api/register-user", rateLimitMiddleware("register", 5, 15 * 60 * 1000), async (req, res) => {
  try {
    const { username, password, phone, deviceId, deviceInfo, referralCode, lastIp } = req.body || {};
    if (!username || !password || !phone) {
      return res.status(400).json({ success: false, error: "ইউজারনেম, পাসওয়ার্ড এবং ফোন নাম্বার প্রদান করুন।" });
    }

    const cleanUsername = String(username).trim();
    const cleanPassword = String(password).trim();
    if (cleanPassword.length < 6 || cleanPassword.length > 128) {
      return res.status(400).json({ success: false, error: "পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।" });
    }
    const cleanPhone = String(phone).replace(/\D/g, "").replace(/^88/, "");
    let stdPhone = cleanPhone;
    if (stdPhone.length === 10 && stdPhone.startsWith("1")) {
      stdPhone = "0" + stdPhone;
    }

    if (stdPhone.length !== 11 || !/^01[3-9]\d{8}$/.test(stdPhone)) {
      return res.status(400).json({ success: false, error: "দয়া করে সঠিক ১১ সংখ্যার মোবাইল নাম্বার দিন (যেমন: 01XXXXXXXXX)" });
    }

    const adminApp = getFirebaseAdmin();
    if (!adminApp) {
      return res.status(500).json({ success: false, error: "সার্ভার ডাটাবেস সংযোগে সমস্যা হয়েছে।" });
    }

    const db = adminApp.firestore();
    const auth = adminApp.auth();

    const email = `${cleanUsername.toLowerCase().replace(/\s+/g, '')}@sn777.com`;
    const cleanLower = cleanUsername.toLowerCase();
    if (RESERVED_USERNAMES.has(cleanLower)) {
      return res.status(400).json({ success: false, error: "এই ইউজারনেমটি সংরক্ষিত। অনুগ্রহ করে অন্য একটি ব্যবহার করুন।" });
    }

    // 0. Check local users store first (saves Firestore reads & works 100% during quota exhaustion)
    const localStore = getLocalUsersStore();
    for (const v of Object.values<any>(localStore)) {
      if (!v || typeof v !== "object") continue;
      const vPhoneDigits = String(v.phone || "").replace(/\D/g, "");
      if (vPhoneDigits && (vPhoneDigits === stdPhone || vPhoneDigits === "88" + stdPhone || vPhoneDigits.endsWith(stdPhone))) {
        return res.status(400).json({ success: false, error: "এই মোবাইল নাম্বারটি ইতিমধ্যে ব্যবহৃত হয়েছে! একটি মোবাইল নাম্বারে একবারই একাউন্ট খোলা যাবে।" });
      }
      if (v.username && String(v.username).toLowerCase() === cleanLower) {
        return res.status(400).json({ success: false, error: "এই ইউজারনেমটি ইতিমধ্যে ব্যবহৃত হয়েছে। অনুগ্রহ করে অন্য একটি ব্যবহার করুন।" });
      }
    }

    // 1. Check if phone/username already used in Firestore (only if quota clear)
    if (Date.now() >= firestoreQuotaExceededUntil) {
      try {
        const phoneSnap = await db.collection("users").where("phone", "in", [stdPhone, "+880 " + stdPhone, "+880" + stdPhone, stdPhone.slice(1)]).limit(1).get();
        if (!phoneSnap.empty) {
          return res.status(400).json({ success: false, error: "এই মোবাইল নাম্বারটি ইতিমধ্যে ব্যবহৃত হয়েছে! একটি মোবাইল নাম্বারে একবারই একাউন্ট খোলা যাবে।" });
        }
      } catch (e: any) {
        if (isFirestoreQuotaError(e)) markFirestoreQuotaBlocked(e);
      }

      try {
        const userSnap = await db.collection("users").where("username", "==", cleanUsername).limit(1).get();
        if (!userSnap.empty) {
          return res.status(400).json({ success: false, error: "এই ইউজারনেমটি ইতিমধ্যে ব্যবহৃত হয়েছে। অনুগ্রহ করে অন্য একটি ব্যবহার করুন।" });
        }
      } catch (e: any) {
        if (isFirestoreQuotaError(e)) markFirestoreQuotaBlocked(e);
      }
    }

    // 2. Create or verify user in Firebase Auth (with Identity Toolkit REST fallback if Admin IAM unavailable)
    let uid = "";
    try {
      const newAuthUser = await auth.createUser({
        email,
        password: cleanPassword,
        displayName: cleanUsername
      });
      uid = newAuthUser.uid;
    } catch (authErr: any) {
      if (authErr.code === "auth/email-already-exists") {
        let canReuseOrphan = false;
        try {
          const existingAuth = await auth.getUserByEmail(email);
          if (existingAuth) {
            if (Date.now() >= firestoreQuotaExceededUntil) {
              const existingDoc = await db.collection("users").doc(existingAuth.uid).get().catch((err: any) => {
                if (isFirestoreQuotaError(err)) markFirestoreQuotaBlocked(err);
                return null;
              });
              if (existingDoc && (!existingDoc.exists || !existingDoc.data()?.username || existingDoc.data()?.username === "User")) {
                uid = existingAuth.uid;
                await auth.updateUser(uid, { password: cleanPassword }).catch(() => {});
                canReuseOrphan = true;
              }
            }
          }
        } catch (e) {}
        if (!canReuseOrphan) {
          return res.status(400).json({ success: false, error: "এই ইউজারনেমটি ইতিমধ্যে ব্যবহৃত হয়েছে। অনুগ্রহ করে অন্য একটি ব্যবহার করুন।" });
        }
      } else {
        // Fallback: Identity Toolkit REST signUp
        try {
          const restRes = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${FS_API_KEY}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, password: cleanPassword, returnSecureToken: true }),
            signal: AbortSignal.timeout(8000)
          });
          const restData: any = await restRes.json().catch(() => ({}));
          if (restRes.ok && restData?.localId) {
            uid = String(restData.localId);
          } else {
            const msg = String(restData?.error?.message || authErr.message || "");
            if (msg.includes("EMAIL_EXISTS")) {
              return res.status(400).json({ success: false, error: "এই ইউজারনেমটি ইতিমধ্যে ব্যবহৃত হয়েছে। অনুগ্রহ করে অন্য একটি ব্যবহার করুন।" });
            }
            return res.status(400).json({ success: false, error: "রেজিস্ট্রেশন করতে সমস্যা হয়েছে।" });
          }
        } catch {
          return res.status(400).json({ success: false, error: authErr.message || "রেজিস্ট্রেশন করতে সমস্যা হয়েছে।" });
        }
      }
    }

    // 3. Handle referral parent if provided (check local store first, then Firestore if quota clear)
    let parentId = "";
    let affiliateParent = "";
    if (referralCode) {
      const cleanRef = String(referralCode).trim();
      const upperRef = cleanRef.toUpperCase();
      for (const v of Object.values<any>(localStore)) {
        if (!v || typeof v !== "object") continue;
        if (
          v.inviteCode === cleanRef ||
          v.inviteCode === "sn_" + upperRef ||
          (v.username && String(v.username).toLowerCase() === cleanRef.toLowerCase())
        ) {
          parentId = String(v.uid || v.id || "");
          break;
        }
      }
      if (!parentId && Date.now() >= firestoreQuotaExceededUntil) {
        try {
          let refSnap = await db.collection("users").where("inviteCode", "==", cleanRef).limit(1).get().catch((e: any) => { if (isFirestoreQuotaError(e)) markFirestoreQuotaBlocked(e); return null; });
          if ((!refSnap || refSnap.empty) && !upperRef.startsWith("SN_")) {
            refSnap = await db.collection("users").where("inviteCode", "==", "sn_" + upperRef).limit(1).get().catch(() => null);
          }
          if (!refSnap || refSnap.empty) {
            refSnap = await db.collection("users").where("username", "==", cleanRef).limit(1).get().catch(() => null);
          }
          if (refSnap && !refSnap.empty) {
            parentId = refSnap.docs[0].id;
          }
        } catch (e) {}
      }
      try {
        const localMatchedAff = findAffiliateByCodeOrUsername(cleanRef);
        let affMatchSnap: any = null;
        if (Date.now() >= firestoreQuotaExceededUntil) {
          affMatchSnap = await db.collection("affiliates").where("refCode", "==", upperRef).limit(1).get().catch((e: any) => { if (isFirestoreQuotaError(e)) markFirestoreQuotaBlocked(e); return null; });
          if (!affMatchSnap || affMatchSnap.empty) {
            affMatchSnap = await db.collection("affiliates").where("username", "==", cleanRef).limit(1).get().catch(() => null);
          }
        }
        if (affMatchSnap && !affMatchSnap.empty) {
          const affDocSnap = affMatchSnap.docs[0];
          const affData = affDocSnap.data();
          affiliateParent = affData.username || affDocSnap.id;
          await safeFirestoreSet("affiliates", affDocSnap.id, { totalReferrals: (affData.totalReferrals || 0) + 1 });
          saveAffiliateRecord({ ...affData, username: affiliateParent, totalReferrals: (affData.totalReferrals || 0) + 1 });
        } else if (localMatchedAff) {
          affiliateParent = localMatchedAff.username;
          saveAffiliateRecord({ ...localMatchedAff, totalReferrals: Number(localMatchedAff.totalReferrals || 0) + 1 });
        }
      } catch (e) {}
    }

    // 4. Write complete user profile locally FIRST + safeFirestoreSet (queues automatically if quota exceeded!)
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    const inviteCode = "sn_" + Math.random().toString(36).substring(2, 9).toUpperCase();

    const passwordHash = hashUserPassword(cleanPassword);
    const userProfile = {
      uid,
      name: cleanUsername,
      username: cleanUsername,
      email,
      phone: stdPhone,
      passwordHash,
      birthday: "১৯৯৮/০১/০১",
      rank: "Bronze",
      points: 0,
      balance: "777.00",
      testCoin: 0,
      totalDeposited: 0,
      approvedDepositsCount: 0,
      adminApproved: false,
      withdrawEnabled: false,
      status: "active",
      isBlocked: false,
      parentId: parentId || "",
      affiliateParent: affiliateParent || "",
      referralCode: referralCode ? String(referralCode).trim() : "",
      rewardTier: parentId ? 1 : 0,
      inviteCode,
      referralEarnings: 0,
      totalReferrals: 0,
      personalWinRate: 50,
      role: "user",
      registrationDate: nowIso,
      deviceId: deviceId || "",
      deviceInfo: deviceInfo || "Android Device",
      lastIp: lastIp || (req.headers["x-forwarded-for"] as string) || req.ip || "",
      lastActive: nowIso,
      lastActiveTime: nowMs,
      isOnline: true
    };

    saveLocalUserStore(uid, userProfile);
    await safeFirestoreSet("users", uid, sanitizeUserForResponse(userProfile));
    if (!affiliateParent && (parentId || referralCode)) {
      await creditNormalUserReferralBonus({
        referredUid: uid,
        referredUsername: cleanUsername,
        referralCodeOrParentId: parentId || String(referralCode || "").trim(),
        bonusAmount: 50,
        tier: "signup"
      }).catch(() => {});
    }

    const regPresence = {
      uid,
      username: cleanUsername,
      phone: stdPhone,
      balance: "777.00",
      deviceInfo: deviceInfo || "Android Device",
      deviceId: deviceId || "",
      lastActiveTime: nowMs,
      isOnline: true
    };
    onlineUsersTracker.set(uid, regPresence);
    recordBalanceAudit(uid, cleanUsername, 0, 777, "নতুন একাউন্ট সাইনআপ বোনাস", "signup");

    const safeProfile = sanitizeUserForResponse(userProfile);
    cachedUsersList = [{ id: uid, uid, ...safeProfile }, ...cachedUsersList.filter(u => u.id !== uid)];
    broadcastPresenceEvent({
      type: "presence",
      user: { id: uid, uid, ...safeProfile, ...regPresence },
      onlineCount: getOnlineUsersCount(),
      ts: nowMs
    });
    const customToken = await auth.createCustomToken(uid).catch(() => "");

    return res.json({
      success: true,
      customToken,
      user: safeProfile
    });
  } catch (err: any) {
    console.error("Register user error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Secure server-side login endpoint (mandatory password check, lockout protection & sanitized output)
app.post("/api/login-user", rateLimitMiddleware("login", 12, 15 * 60 * 1000), async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ success: false, error: "ইউজারনেম এবং পাসওয়ার্ড প্রদান করুন।" });
    }
    const cleanUser = String(username).trim();
    const cleanLower = cleanUser.toLowerCase();
    const cleanPass = String(password).trim();
    const cleanEmail = cleanUser.includes("@") ? cleanLower : `${cleanLower.replace(/\s+/g, '')}@sn777.com`;

    const lockEntry = loginLockoutMap.get(cleanLower);
    if (lockEntry && Date.now() < lockEntry.lockedUntil) {
      return res.status(429).json({ success: false, error: "অতিরিক্ত ভুল পাসওয়ার্ড চেষ্টার কারণে একাউন্ট সাময়িকভাবে লক করা হয়েছে। ১৫ মিনিট পর আবার চেষ্টা করুন।" });
    }

    const adminApp = getFirebaseAdmin();
    if (!adminApp) {
      return res.status(500).json({ success: false, error: "ডাটাবেস সংযোগে সমস্যা হয়েছে।" });
    }
    const db = adminApp.firestore();
    const auth = adminApp.auth();

    let userData: any = null;
    let uid = "";

    // 1. Check local users store & cached users first (saves 3 Firestore reads per login!)
    const localStore = getLocalUsersStore();
    for (const v of Object.values<any>(localStore)) {
      if (!v || typeof v !== "object") continue;
      const vUser = String(v.username || "").trim().toLowerCase();
      const vEmail = String(v.email || "").trim().toLowerCase();
      const vPhone = String(v.phone || "").trim();
      if (vUser === cleanLower || vEmail === cleanEmail || (vPhone && vPhone === cleanUser)) {
        userData = v;
        uid = String(v.uid || v.id || "").trim();
        break;
      }
    }

    // 2. Check Firebase Auth (does NOT consume Firestore quota)
    if (!uid) {
      try {
        const authUser = await auth.getUserByEmail(cleanEmail);
        if (authUser) {
          uid = authUser.uid;
          if (!userData) {
            const exactLocalBal = getLocalUserBalanceExact(uid);
            userData = {
              uid,
              username: authUser.email ? authUser.email.split("@")[0] : cleanUser,
              name: authUser.displayName || cleanUser,
              email: authUser.email || cleanEmail,
              phone: authUser.phoneNumber || "",
              status: "active",
              balance: exactLocalBal !== null ? exactLocalBal.toFixed(2) : undefined,
              balanceUnavailable: exactLocalBal === null,
              totalDeposited: 0,
              role: "user"
            };
          }
        }
      } catch {}
    }

    // 3. Query Firestore if needed or reconcile latest Firestore balance on login
    if ((!userData || !uid) && Date.now() >= firestoreQuotaExceededUntil) {
      try {
        const queries = [
          db.collection("users").where("username", "==", cleanUser).limit(1).get(),
          db.collection("users").where("email", "==", cleanEmail).limit(1).get(),
          db.collection("users").where("phone", "==", cleanUser).limit(1).get()
        ];
        const snaps = await Promise.all(queries);
        for (const snap of snaps) {
          if (!snap.empty) {
            uid = snap.docs[0].id;
            userData = snap.docs[0].data();
            break;
          }
        }
      } catch (fsErr: any) {
        if (isFirestoreQuotaError(fsErr)) {
          markFirestoreQuotaBlocked(fsErr);
        }
      }
    } else if (uid && !isGenericUid(uid) && Date.now() >= firestoreQuotaExceededUntil) {
      try {
        const fsDoc = await firestoreRestGet("users", uid, DEFAULT_FS_DB_ID);
        if (fsDoc) {
          const fsBalNum = parseBalNum(fsDoc.balance);
          const fsExplicitBalTs = getDocBalanceTs(fsDoc);
          const localTxMs = getDocBalanceTs(userData);
          const fsIsNewer = fsExplicitBalTs > 0
            ? (localTxMs === 0 || fsExplicitBalTs >= localTxMs)
            : (localTxMs === 0);
          if (fsBalNum !== null && (!userData || userData.balance === undefined || fsIsNewer)) {
            userData = {
              ...(userData || {}),
              ...fsDoc,
              uid,
              balance: fsBalNum.toFixed(2),
              balanceUnavailable: false,
              ...(fsExplicitBalTs > 0 ? { lastNexusTxAt: fsExplicitBalTs, balanceUpdatedAt: new Date(fsExplicitBalTs).toISOString() } : {})
            };
          } else if (!userData) {
            userData = { ...fsDoc, uid, balanceUnavailable: false };
          }
        } else if (!userData || userData.balance === undefined) {
          const docSnap = await db.collection("users").doc(uid).get();
          if (docSnap.exists) {
            userData = { ...(userData || {}), ...docSnap.data(), uid, balanceUnavailable: false };
          }
        }
      } catch (fsErr: any) {
        if (isFirestoreQuotaError(fsErr)) markFirestoreQuotaBlocked(fsErr);
      }
    }

    // Check BigBang in-memory sandbox wallet ONLY if it holds a strictly newer post-game balance
    if (uid && userData) {
      const bdtPerUsd = getBigBangBdtPerUsd();
      const bbKeys = [uid, `sn_${uid}`, String(userData.username || "").trim(), `sn_${String(userData.username || "").trim()}`].filter(Boolean);
      for (const bk of bbKeys) {
        const w = bigbangSandboxWallets.get(bk);
        if (w) {
          const wTs = Date.parse(String(w.updatedAt || "")) || 0;
          const curTxTs = getDocBalanceTs(userData);
          if (wTs > curTxTs + 50) {
            const bbMatchesSeed = Math.abs(Number(w.usdBalance) - bdtToUsd(w.lastSeededBdt, bdtPerUsd)) < 0.005;
            const derivedBdt = bbMatchesSeed
              ? Number(w.lastSeededBdt)
              : Math.max(0, Math.round((Number(w.usdBalance) * bdtPerUsd) * 100) / 100);
            userData.balance = derivedBdt.toFixed(2);
            userData.balanceUnavailable = false;
            userData.lastNexusTxAt = wTs;
            userData.balanceUpdatedAt = new Date(wTs).toISOString();
          }
          break;
        }
      }
    }

    if (userData && userData.balance === undefined) {
      userData.balanceUnavailable = true;
      userData.quotaExceeded = Date.now() < firestoreQuotaExceededUntil;
    }

    if (!userData || !uid) {
      return res.status(401).json({ success: false, error: "ইউজারনেম বা পাসওয়ার্ড সঠিক নয়।" });
    }

    // Mandatory password verification before issuing token or profile!
    let passwordVerified = false;
    const storedHash = String(userData.passwordHash || "");
    const legacyPlain = String(userData.password || "");

    if (storedHash) {
      passwordVerified = verifyUserPassword(cleanPass, storedHash);
    } else if (legacyPlain) {
      passwordVerified = verifyUserPassword(cleanPass, legacyPlain);
      if (passwordVerified) {
        userData.passwordHash = hashUserPassword(cleanPass);
      }
    }

    if (!passwordVerified) {
      // Fallback: verify directly against Firebase Auth REST signInWithPassword using the email
      const emailForCheck = String(userData.email || cleanEmail).trim().toLowerCase();
      try {
        const authCheck = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FS_API_KEY}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: emailForCheck, password: cleanPass, returnSecureToken: true }),
          signal: AbortSignal.timeout(5000)
        });
        if (authCheck.ok) {
          const authJson: any = await authCheck.json().catch(() => null);
          if (authJson && authJson.localId && (!uid || authJson.localId === uid)) {
            passwordVerified = true;
            uid = String(authJson.localId);
            userData.passwordHash = hashUserPassword(cleanPass);
          }
        }
      } catch {}
    }

    if (!passwordVerified) {
      const prevFails = (loginLockoutMap.get(cleanLower)?.fails || 0) + 1;
      loginLockoutMap.set(cleanLower, {
        fails: prevFails,
        lockedUntil: prevFails >= 8 ? Date.now() + 15 * 60 * 1000 : 0
      });
      return res.status(401).json({ success: false, error: "ভুল পাসওয়ার্ড! সঠিক পাসওয়ার্ড দিন।" });
    }
    loginLockoutMap.delete(cleanLower);
    delete userData.password;

    if (userData.status === "disabled" || userData.isBlocked === true) {
      return res.status(403).json({ success: false, error: "আপনার একাউন্টটি সাময়িকভাবে বন্ধ আছে।" });
    }

    // Save to local users store & push live presence immediately on login (forceBalance preserves decreased balances)
    const nowLoginMs = Date.now();
    if (userData && userData.balance !== undefined) {
      saveLocalUserStore(uid, {
        ...userData,
        uid,
        _forceBalance: true,
        isOnline: true,
        lastActiveTime: nowLoginMs
      });
    }
    const safeUserData = sanitizeUserForResponse(userData);
    const loginPresence: UserPresenceRecord = {
      uid,
      username: String(safeUserData.username || cleanUser),
      lastActiveTime: nowLoginMs,
      isOnline: true,
      ...(safeUserData.phone ? { phone: String(safeUserData.phone) } : {}),
      ...(safeUserData.deviceInfo ? { deviceInfo: String(safeUserData.deviceInfo) } : {}),
      ...(safeUserData.balance !== undefined ? { balance: String(safeUserData.balance) } : {})
    };
    onlineUsersTracker.set(uid, loginPresence);
    const cachedIdxLogin = cachedUsersList.findIndex(u => u.id === uid || u.uid === uid);
    if (cachedIdxLogin >= 0) {
      cachedUsersList[cachedIdxLogin] = {
        ...sanitizeUserForResponse(cachedUsersList[cachedIdxLogin]),
        ...(safeUserData.balance !== undefined ? { balance: String(safeUserData.balance) } : {}),
        isOnline: true,
        lastActiveTime: nowLoginMs
      };
    } else {
      cachedUsersList.unshift({ id: uid, uid, ...safeUserData, isOnline: true, lastActiveTime: nowLoginMs });
    }
    broadcastPresenceEvent({
      type: "presence",
      user: { id: uid, uid, ...safeUserData, ...loginPresence },
      onlineCount: getOnlineUsersCount(),
      ts: nowLoginMs
    });

    const customToken = await auth.createCustomToken(uid).catch(() => "");

    return res.json({
      success: true,
      uid,
      customToken,
      user: {
        uid,
        ...safeUserData,
        isOnline: true,
        lastActiveTime: nowLoginMs
      }
    });
  } catch (err: any) {
    console.error("Login user error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Persistent referral bonus ledger (idempotent ৳50 signup + ৳240 deposit-tier credits)
const REFERRAL_LEDGER_FILE = path.join(process.cwd(), "data", "referral_bonus_ledger.json");

function getReferralLedger(): Record<string, any> {
  const val = readJsonStoreCached<Record<string, any>>(REFERRAL_LEDGER_FILE, {});
  return (val && typeof val === "object" && !Array.isArray(val)) ? val : {};
}

function saveReferralLedger(ledger: Record<string, any>) {
  setJsonStoreCached(REFERRAL_LEDGER_FILE, ledger, 250);
}

async function resolveNormalReferrerUser(codeOrId: string): Promise<{ uid: string; username: string; doc: any } | null> {
  const clean = String(codeOrId || "").trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  const upper = clean.toUpperCase();

  // Do not treat affiliates as normal users
  if (findAffiliateByCodeOrUsername(clean)) return null;

  const store = getLocalUsersStore();
  for (const [k, u] of Object.entries<any>(store)) {
    if (!u || typeof u !== "object") continue;
    const uUid = String(u.uid || u.id || k).trim();
    const uName = String(u.username || "").trim();
    const uInvite = String(u.inviteCode || "").trim();
    if (
      uUid === clean ||
      (uInvite && (uInvite.toLowerCase() === lower || uInvite.toUpperCase() === "SN_" + upper)) ||
      (uName && uName.toLowerCase() === lower)
    ) {
      return { uid: uUid, username: uName || uUid, doc: u };
    }
  }

  for (const u of cachedUsersList) {
    const uUid = String(u.uid || u.id || "").trim();
    const uName = String(u.username || "").trim();
    const uInvite = String(u.inviteCode || "").trim();
    if (
      (uUid && uUid === clean) ||
      (uInvite && (uInvite.toLowerCase() === lower || uInvite.toUpperCase() === "SN_" + upper)) ||
      (uName && uName.toLowerCase() === lower)
    ) {
      return { uid: uUid, username: uName || uUid, doc: u };
    }
  }

  const adminApp = getFirebaseAdmin();
  if (adminApp && Date.now() >= firestoreQuotaExceededUntil) {
    try {
      const db = adminApp.firestore();
      if (clean.length > 15) {
        const direct = await db.collection("users").doc(clean).get().catch(() => null);
        if (direct && direct.exists) {
          const d: any = direct.data() || {};
          return { uid: direct.id, username: d.username || direct.id, doc: d };
        }
      }
      let snap = await db.collection("users").where("inviteCode", "==", clean).limit(1).get().catch(() => null);
      if ((!snap || snap.empty) && !upper.startsWith("SN_")) {
        snap = await db.collection("users").where("inviteCode", "==", "sn_" + upper).limit(1).get().catch(() => null);
      }
      if (!snap || snap.empty) {
        snap = await db.collection("users").where("username", "==", clean).limit(1).get().catch(() => null);
      }
      if (snap && !snap.empty) {
        const d: any = snap.docs[0].data() || {};
        return { uid: snap.docs[0].id, username: d.username || snap.docs[0].id, doc: d };
      }
    } catch (e) {}
  }

  if (clean.length > 15 && Date.now() >= firestoreQuotaExceededUntil) {
    const rDoc = await firestoreRestGet("users", clean, DEFAULT_FS_DB_ID)
      || (CUSTOM_FS_DB_ID !== DEFAULT_FS_DB_ID ? await firestoreRestGet("users", clean, CUSTOM_FS_DB_ID) : null);
    if (rDoc) {
      return { uid: clean, username: rDoc.username || clean, doc: rDoc };
    }
  }

  return null;
}

async function creditNormalUserReferralBonus(params: {
  referredUid: string;
  referredUsername?: string;
  referralCodeOrParentId: string;
  bonusAmount: number;
  tier: "signup" | "deposit_100";
}) {
  const cleanReferredUid = String(params.referredUid || "").trim();
  const cleanReferredName = String(params.referredUsername || "").trim();
  const rawRef = String(params.referralCodeOrParentId || "").trim();
  const bonusAmount = Number(params.bonusAmount || 0);

  if (!cleanReferredUid || isGenericUid(cleanReferredUid) || !rawRef || bonusAmount <= 0) {
    return { credited: false, reason: "invalid_params" };
  }

  const ledger = getReferralLedger();
  const ledgerKey = `${cleanReferredUid}:${params.tier}`;
  if (ledger[ledgerKey]?.credited) {
    return { credited: false, alreadyCredited: true, parentId: ledger[ledgerKey].parentId };
  }

  if (findAffiliateByCodeOrUsername(rawRef)) {
    return { credited: false, reason: "is_affiliate" };
  }

  const parent = await resolveNormalReferrerUser(rawRef);
  if (!parent || !parent.uid || isGenericUid(parent.uid)) {
    return { credited: false, reason: "referrer_not_found" };
  }

  // Block self-referral
  if (
    parent.uid === cleanReferredUid ||
    (cleanReferredName && parent.username && parent.username.toLowerCase() === cleanReferredName.toLowerCase())
  ) {
    return { credited: false, reason: "self_referral_blocked" };
  }

  const store = getLocalUsersStore();
  const localParent = store[parent.uid] || store[parent.username.toLowerCase()] || parent.doc || {};

  let fsDoc: any = null;
  if (Date.now() >= firestoreQuotaExceededUntil) {
    try {
      const adminApp = getFirebaseAdmin();
      if (adminApp) {
        const s = await adminApp.firestore().collection("users").doc(parent.uid).get().catch(() => null);
        if (s && s.exists) fsDoc = s.data();
      }
      if (!fsDoc) {
        fsDoc = await firestoreRestGet("users", parent.uid, DEFAULT_FS_DB_ID)
          || (CUSTOM_FS_DB_ID !== DEFAULT_FS_DB_ID ? await firestoreRestGet("users", parent.uid, CUSTOM_FS_DB_ID) : null);
      }
    } catch (e) {}
  }

  const localExact = getLocalUserBalanceExact(parent.uid) ?? getLocalUserBalanceExact(parent.username) ?? 0;
  const fsBal = parseBalNum(fsDoc?.balance) ?? parseBalNum(parent.doc?.balance) ?? 0;
  const baseBal = Math.max(localExact, fsBal);
  const newBal = Number((baseBal + bonusAmount).toFixed(2));
  const baseEarn = Math.max(Number(localParent.referralEarnings || 0), Number(fsDoc?.referralEarnings || 0));
  const newEarn = Number((baseEarn + bonusAmount).toFixed(2));
  const baseRefs = Math.max(Number(localParent.totalReferrals || 0), Number(fsDoc?.totalReferrals || 0));
  const refIncrement = params.tier === "signup" ? 1 : 0;
  const newTotalRefs = baseRefs + refIncrement;

  const updateFields: Record<string, any> = {
    balance: newBal.toFixed(2),
    referralEarnings: newEarn,
    totalReferrals: newTotalRefs
  };

  let firestorePatched = false;
  if (Date.now() >= firestoreQuotaExceededUntil) {
    const adminApp = getFirebaseAdmin();
    if (adminApp) {
      try {
        await adminApp.firestore().collection("users").doc(parent.uid).set(updateFields, { merge: true });
        firestorePatched = true;
      } catch (e) {}
    }
    if (!firestorePatched) {
      const p1 = await firestoreRestPatch("users", parent.uid, updateFields, DEFAULT_FS_DB_ID).catch(() => false);
      const p2 = CUSTOM_FS_DB_ID !== DEFAULT_FS_DB_ID
        ? await firestoreRestPatch("users", parent.uid, updateFields, CUSTOM_FS_DB_ID).catch(() => false)
        : false;
      firestorePatched = Boolean(p1 || p2);
    }
  }

  const prevPendingBonus = Number(localParent.pendingReferralBonus || 0);
  const prevPendingEarn = Number(localParent.pendingReferralEarnings || 0);
  const prevPendingRefs = Number(localParent.pendingTotalReferrals || 0);

  saveLocalUserStore(parent.uid, {
    ...localParent,
    uid: parent.uid,
    username: parent.username,
    balance: newBal.toFixed(2),
    referralEarnings: newEarn,
    totalReferrals: newTotalRefs,
    ...(firestorePatched ? {} : {
      pendingReferralBonus: Number((prevPendingBonus + bonusAmount).toFixed(2)),
      pendingReferralEarnings: Number((prevPendingEarn + bonusAmount).toFixed(2)),
      pendingTotalReferrals: prevPendingRefs + refIncrement
    })
  });
  updateLocalUserBalance(parent.uid, newBal.toFixed(2), 0, false);

  const nowIso = new Date().toISOString();
  saveLocalTransaction({
    id: `REF_${params.tier.toUpperCase()}_${cleanReferredUid}`,
    order_no: `REF_${params.tier.toUpperCase()}_${cleanReferredUid}`,
    type: "referral_bonus",
    uid: parent.uid,
    username: parent.username,
    referredUid: cleanReferredUid,
    referredUsername: cleanReferredName || cleanReferredUid,
    amount: bonusAmount,
    finalCredit: bonusAmount,
    status: "approved",
    credited: true,
    description: params.tier === "signup"
      ? `রেফারেল সাইন আপ বোনাস (৳${bonusAmount}) — ${cleanReferredName || cleanReferredUid}`
      : `রেফারেল প্রথম ডিপোজিট বোনাস (৳${bonusAmount}) — ${cleanReferredName || cleanReferredUid}`,
    timestamp: nowIso,
    createdAt: nowIso
  });

  ledger[ledgerKey] = {
    credited: true,
    tier: params.tier,
    bonusAmount,
    parentId: parent.uid,
    parentUsername: parent.username,
    referredUid: cleanReferredUid,
    referredUsername: cleanReferredName,
    firestorePatched,
    timestamp: nowIso
  };
  saveReferralLedger(ledger);

  return {
    credited: true,
    parentId: parent.uid,
    parentUsername: parent.username,
    newBalance: newBal.toFixed(2),
    firestorePatched
  };
}

// Persistent affiliate disk store + in-memory cache + deterministic referral code helper
const AFFILIATES_STORE_FILE = path.join(process.cwd(), "data", "affiliates_store.json");
const affiliateMemoryStore = new Map<string, any>();

function buildAffiliateCode(username: string): string {
  return crypto.createHash("md5").update("sn777_aff_" + String(username || "").trim().toLowerCase()).digest("hex").slice(0, 6).toUpperCase();
}

function hashAffiliatePassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${hash}`;
}

function verifyAffiliatePassword(password: string, stored: string): boolean {
  if (!stored || !password) return false;
  if (stored.startsWith("scrypt:")) {
    const parts = stored.split(":");
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, "hex");
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  }
  const bufA = Buffer.from(String(password), "utf8");
  const bufB = Buffer.from(String(stored), "utf8");
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function getAffiliatesStore(): Record<string, any> {
  const disk = readJsonStoreCached<Record<string, any>>(AFFILIATES_STORE_FILE, {});
  const merged: Record<string, any> = {};
  if (disk && typeof disk === "object" && !Array.isArray(disk)) {
    for (const [k, v] of Object.entries(disk)) {
      if (v && typeof v === "object") merged[k.toLowerCase()] = v;
    }
  }
  for (const [k, v] of affiliateMemoryStore.entries()) {
    if (v && typeof v === "object") {
      merged[k.toLowerCase()] = { ...(merged[k.toLowerCase()] || {}), ...v };
    }
  }
  return merged;
}

function saveAffiliateRecord(aff: any): any {
  if (!aff || !aff.username) return aff;
  const cleanUser = String(aff.username).trim();
  const key = cleanUser.toLowerCase();
  const store = getAffiliatesStore();
  const existing = store[key] || {};
  const refCode = String(aff.refCode || existing.refCode || buildAffiliateCode(cleanUser)).toUpperCase();
  const updated = {
    ...existing,
    ...aff,
    username: existing.username || cleanUser,
    refCode,
    refLink: aff.refLink || existing.refLink || `https://sn777.site/?ref=${refCode}`,
    updatedAt: new Date().toISOString()
  };
  affiliateMemoryStore.set(key, updated);
  store[key] = updated;
  setJsonStoreCached(AFFILIATES_STORE_FILE, store, 200);
  return updated;
}

function findAffiliateByCodeOrUsername(codeOrUser: string): any | null {
  const clean = String(codeOrUser || "").trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  const upper = clean.toUpperCase();
  const store = getAffiliatesStore();
  if (store[lower]) return store[lower];
  for (const aff of Object.values<any>(store)) {
    if (!aff) continue;
    const u = String(aff.username || "").trim();
    const rc = String(aff.refCode || buildAffiliateCode(u)).trim().toUpperCase();
    if (u.toLowerCase() === lower || rc === upper) {
      return { ...aff, username: u, refCode: rc };
    }
  }
  return null;
}

function getApprovedDepositsByUserMap(): Map<string, number> {
  const map = new Map<string, number>();
  const txList = getLocalTransactions();
  for (const t of txList) {
    if (!t || t.type !== "deposit") continue;
    const isApproved = t.status === "approved" || t.credited === true;
    const isRejected = t.status === "cancelled" || t.status === "rejected" || Boolean(t.cancelled);
    if (!isApproved || isRejected) continue;
    const amt = Number(t.amount || t.finalCredit || 0);
    if (amt <= 0) continue;
    if (t.uid && !isGenericUid(t.uid)) {
      const kUid = `uid:${String(t.uid).trim()}`;
      map.set(kUid, (map.get(kUid) || 0) + amt);
    }
    if (t.username && !isGenericUid(t.username)) {
      const kUser = `user:${String(t.username).trim().toLowerCase()}`;
      map.set(kUser, (map.get(kUser) || 0) + amt);
    }
  }
  return map;
}

async function computeAffiliateDashboardData(cleanUser: string, originHost?: string) {
  const lowerUser = cleanUser.toLowerCase();
  let affData: any = findAffiliateByCodeOrUsername(cleanUser);
  const firestoreWithdrawals: any[] = [];
  const rawReferredMap = new Map<string, any>();

  const refCode = String(affData?.refCode || buildAffiliateCode(cleanUser)).toUpperCase();
  const userMatchesAffiliate = (u: any): boolean => {
    if (!u || typeof u !== "object") return false;
    const ap = String(u.affiliateParent || "").trim();
    const pid = String(u.parentId || "").trim();
    const rc = String(u.referralCode || "").trim();
    return (
      ap.toLowerCase() === lowerUser ||
      ap.toUpperCase() === refCode ||
      pid.toLowerCase() === lowerUser ||
      pid.toUpperCase() === refCode ||
      rc.toUpperCase() === refCode ||
      rc.toLowerCase() === lowerUser
    );
  };

  const addRawUser = (u: any, fallbackId?: string) => {
    if (!u) return;
    const uid = String(u.uid || u.id || fallbackId || "").trim();
    const uname = String(u.username || "").trim();
    const dedupKey = uid && !uid.startsWith("user_") ? uid : (uname ? `uname:${uname.toLowerCase()}` : uid);
    if (!dedupKey) return;
    const existing = rawReferredMap.get(dedupKey) || {};
    rawReferredMap.set(dedupKey, {
      ...existing,
      ...u,
      uid: uid || existing.uid || dedupKey,
      username: (uname && uname !== "User" ? uname : existing.username) || uid || dedupKey,
      totalDeposited: Math.max(Number(existing.totalDeposited || 0), Number(u.totalDeposited || 0))
    });
  };

  const adminApp = getFirebaseAdmin();
  if (adminApp && Date.now() >= firestoreQuotaExceededUntil) {
    try {
      const db = adminApp.firestore();
      const affDocSnap = await db.collection("affiliates").doc(cleanUser).get().catch(() => null);
      if (affDocSnap && affDocSnap.exists) {
        affData = { ...(affData || {}), ...affDocSnap.data(), username: cleanUser };
      }

      const [byAffParent, byAffCode, byParentId, byRefCode] = await Promise.all([
        db.collection("users").where("affiliateParent", "==", cleanUser).limit(200).get().catch(() => null),
        db.collection("users").where("affiliateParent", "==", refCode).limit(200).get().catch(() => null),
        db.collection("users").where("parentId", "==", cleanUser).limit(200).get().catch(() => null),
        db.collection("users").where("referralCode", "==", refCode).limit(200).get().catch(() => null)
      ]);
      [byAffParent, byAffCode, byParentId, byRefCode].forEach(snap => {
        if (snap && !snap.empty) {
          snap.docs.forEach((docSnap: any) => addRawUser(docSnap.data(), docSnap.id));
        }
      });

      const wdSnap = await db.collection("affiliate_withdrawals").where("affiliateUsername", "==", cleanUser).limit(50).get().catch(() => null);
      if (wdSnap && !wdSnap.empty) {
        wdSnap.docs.forEach((d: any) => firestoreWithdrawals.push({ id: d.id, ...d.data() }));
      }
    } catch (e) {}
  }

  // Merge referrals from local_users_store.json & cachedUsersList
  const localUsers = getLocalUsersStore();
  for (const [k, u] of Object.entries<any>(localUsers)) {
    if (userMatchesAffiliate(u)) {
      addRawUser(u, u?.uid || u?.id || k);
    }
  }
  for (const u of cachedUsersList) {
    if (userMatchesAffiliate(u)) {
      addRawUser(u, u?.uid || u?.id);
    }
  }

  const txTotals = getApprovedDepositsByUserMap();
  const referralsList: any[] = [];
  for (const u of rawReferredMap.values()) {
    const uid = String(u.uid || "");
    const uname = String(u.username || uid);
    const txDepUid = txTotals.get(`uid:${uid}`) || 0;
    const txDepUser = txTotals.get(`user:${uname.toLowerCase()}`) || 0;
    const deposited = Math.max(Number(u.totalDeposited || 0), txDepUid, txDepUser);
    referralsList.push({
      uid,
      username: uname,
      registeredAt: u.registrationDate || u.createdAt || u.updatedAt || new Date().toISOString(),
      deposited,
      commissionEarned: Number((deposited * 0.5).toFixed(2)),
      status: deposited > 0 ? "active" : "registered"
    });
  }

  referralsList.sort((a, b) => new Date(b.registeredAt || 0).getTime() - new Date(a.registeredAt || 0).getTime());

  const storedWithdrawals = Array.isArray(affData?.withdrawals) ? affData.withdrawals : [];
  const wdMap = new Map<string, any>();
  [...storedWithdrawals, ...firestoreWithdrawals].forEach((w: any) => {
    if (w && w.id) wdMap.set(String(w.id), w);
  });
  const mergedWithdrawals = Array.from(wdMap.values()).sort((a: any, b: any) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());

  const totalReferrals = Math.max(referralsList.length, Number(affData?.totalReferrals || 0));
  const activeReferrals = referralsList.filter(r => r.deposited > 0).length;
  const activePercent = totalReferrals > 0 ? Math.round((activeReferrals / totalReferrals) * 100) : 0;

  const todayStr = new Date().toISOString().split("T")[0];
  const newToday = referralsList.filter(r => String(r.registeredAt || "").startsWith(todayStr)).length;

  const referredDepositTotal = referralsList.reduce((acc, r) => acc + Number(r.deposited || 0), 0);
  const computedEarnings = Number((referredDepositTotal * 0.5).toFixed(2));
  const totalEarnings = Math.max(computedEarnings, Number(affData?.totalEarnings ?? affData?.earnings ?? 0));
  const totalWithdrawn = mergedWithdrawals.reduce((acc: number, w: any) => w.status !== "rejected" ? acc + Number(w.amount || 0) : acc, 0) || Number(affData?.totalWithdrawn || 0);
  const withdrawableBalance = Math.max(0, Number((totalEarnings - totalWithdrawn).toFixed(2)));

  const commissionsList = referralsList
    .filter(r => r.deposited > 0)
    .map((r, i) => ({
      id: "comm-" + i,
      username: r.username,
      depositAmount: r.deposited,
      commissionAmount: r.commissionEarned,
      date: r.registeredAt,
      note: "50% Deposit Commission"
    }));

  const performance14Days: any[] = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const isoPrefix = d.toISOString().split("T")[0];
    const dd = String(d.getDate()).padStart(2, "0");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dayRefs = referralsList.filter(r => String(r.registeredAt || "").startsWith(isoPrefix));
    const dayEarn = dayRefs.reduce((s, r) => s + Number(r.commissionEarned || 0), 0);
    performance14Days.push({
      dateLabel: `${dd}/${mm}`,
      earnings: Number(dayEarn.toFixed(2)),
      referrals: dayRefs.length
    });
  }

  const baseLinkHost = originHost && !originHost.includes("sn777.site") ? originHost : "https://sn777.site";

  return {
    username: affData?.username || cleanUser,
    email: affData?.email || `${lowerUser}@affiliate.sn777.com`,
    refCode,
    refLink: `${baseLinkHost}/?ref=${refCode}`,
    commissionRate: 50,
    minWithdraw: 500,
    withdrawableBalance,
    totalEarnings,
    totalWithdrawn,
    totalReferrals,
    activeReferrals,
    activePercent,
    newToday,
    referredDepositTotal,
    performance14Days,
    referrals: referralsList,
    commissions: commissionsList,
    withdrawals: mergedWithdrawals
  };
}

// Resolve referral code or username across affiliates and normal users (safe public lookup)
app.get("/api/affiliate/resolve/:code", async (req, res) => {
  try {
    const clean = String(req.params.code || "").trim();
    if (!clean) {
      return res.json({ success: false });
    }
    const lower = clean.toLowerCase();
    const upper = clean.toUpperCase();

    // 1. Check local persistent affiliates store
    const localAff = findAffiliateByCodeOrUsername(clean);
    if (localAff) {
      return res.json({
        success: true,
        type: "affiliate",
        username: localAff.username,
        displayName: localAff.username,
        refCode: localAff.refCode || buildAffiliateCode(localAff.username),
        parentId: ""
      });
    }

    // 2. Check Firestore affiliates if Admin SDK is available
    const adminApp = getFirebaseAdmin();
    if (adminApp && Date.now() >= firestoreQuotaExceededUntil) {
      try {
        const db = adminApp.firestore();
        let affSnap = await db.collection("affiliates").where("refCode", "==", upper).limit(1).get().catch(() => null);
        if (!affSnap || affSnap.empty) {
          affSnap = await db.collection("affiliates").where("username", "==", clean).limit(1).get().catch(() => null);
        }
        if (affSnap && !affSnap.empty) {
          const d: any = affSnap.docs[0].data() || {};
          const uname = d.username || affSnap.docs[0].id;
          const rc = d.refCode || buildAffiliateCode(uname);
          saveAffiliateRecord({ ...d, username: uname, refCode: rc });
          return res.json({
            success: true,
            type: "affiliate",
            username: uname,
            displayName: uname,
            refCode: rc,
            parentId: ""
          });
        }
      } catch (e) {}
    }

    // 3. Check normal users in local store and cachedUsersList
    const localUsers = getLocalUsersStore();
    for (const [k, u] of Object.entries<any>(localUsers)) {
      if (!u || typeof u !== "object") continue;
      const uName = String(u.username || "").trim();
      const uInvite = String(u.inviteCode || "").trim();
      const uUid = String(u.uid || u.id || k).trim();
      if (
        (uInvite && (uInvite.toLowerCase() === lower || uInvite.toUpperCase() === "SN_" + upper)) ||
        (uName && uName.toLowerCase() === lower) ||
        uUid === clean
      ) {
        return res.json({
          success: true,
          type: "user",
          username: uName || uUid,
          displayName: uName || uUid,
          refCode: uInvite || uName,
          parentId: uUid
        });
      }
    }
    for (const u of cachedUsersList) {
      const uName = String(u.username || "").trim();
      const uInvite = String(u.inviteCode || "").trim();
      const uUid = String(u.uid || u.id || "").trim();
      if (
        (uInvite && (uInvite.toLowerCase() === lower || uInvite.toUpperCase() === "SN_" + upper)) ||
        (uName && uName.toLowerCase() === lower) ||
        uUid === clean
      ) {
        return res.json({
          success: true,
          type: "user",
          username: uName || uUid,
          displayName: uName || uUid,
          refCode: uInvite || uName,
          parentId: uUid
        });
      }
    }

    // 4. Check Firestore users via Admin SDK if available
    if (adminApp && Date.now() >= firestoreQuotaExceededUntil) {
      try {
        const db = adminApp.firestore();
        let uSnap = await db.collection("users").where("inviteCode", "==", clean).limit(1).get().catch(() => null);
        if ((!uSnap || uSnap.empty) && !upper.startsWith("SN_")) {
          uSnap = await db.collection("users").where("inviteCode", "==", "sn_" + upper).limit(1).get().catch(() => null);
        }
        if (!uSnap || uSnap.empty) {
          uSnap = await db.collection("users").where("username", "==", clean).limit(1).get().catch(() => null);
        }
        if (uSnap && !uSnap.empty) {
          const d: any = uSnap.docs[0].data() || {};
          const uUid = uSnap.docs[0].id;
          return res.json({
            success: true,
            type: "user",
            username: d.username || uUid,
            displayName: d.username || d.name || uUid,
            refCode: d.inviteCode || d.username || clean,
            parentId: uUid
          });
        }
      } catch (e) {}
    }

    return res.json({ success: false });
  } catch (err: any) {
    return res.json({ success: false, error: err?.message });
  }
});

// Track user signup attribution & server-side referral bonus crediting from client-side registration
app.post("/api/affiliate/track-signup", requireAuth, async (req: any, res) => {
  try {
    const { uid, username, phone, referralCode, parentId, affiliateParent, registrationDate, inviteCode } = req.body || {};
    const cleanUid = String(uid || req.auth?.uid || "").trim();
    const cleanUsername = String(username || "").trim();
    if (!cleanUid || isGenericUid(cleanUid)) {
      return res.status(400).json({ success: false, error: "Missing or invalid uid" });
    }
    if (!isOwnedByAuth(req.auth, cleanUid)) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }

    const rawRef = String(referralCode || affiliateParent || "").trim();
    let resolvedAffParent = String(affiliateParent || "").trim();
    let resolvedParentId = String(parentId || "").trim();
    let resolvedRefCode = rawRef;

    if (rawRef) {
      const aff = findAffiliateByCodeOrUsername(rawRef);
      if (aff) {
        resolvedAffParent = aff.username;
        resolvedRefCode = aff.refCode || buildAffiliateCode(aff.username);
      } else {
        const adminApp = getFirebaseAdmin();
        if (adminApp && Date.now() >= firestoreQuotaExceededUntil) {
          try {
            const db = adminApp.firestore();
            let affSnap = await db.collection("affiliates").where("refCode", "==", rawRef.toUpperCase()).limit(1).get().catch(() => null);
            if (!affSnap || affSnap.empty) {
              affSnap = await db.collection("affiliates").where("username", "==", rawRef).limit(1).get().catch(() => null);
            }
            if (affSnap && !affSnap.empty) {
              const d: any = affSnap.docs[0].data() || {};
              resolvedAffParent = d.username || affSnap.docs[0].id;
              resolvedRefCode = d.refCode || buildAffiliateCode(resolvedAffParent);
              saveAffiliateRecord({ ...d, username: resolvedAffParent, refCode: resolvedRefCode });
            }
          } catch (e) {}
        }
      }

      if (!resolvedAffParent) {
        const normalParent = await resolveNormalReferrerUser(resolvedParentId || rawRef);
        if (normalParent && normalParent.uid && normalParent.uid !== cleanUid) {
          resolvedParentId = normalParent.uid;
        }
      }
    } else if (resolvedParentId && !resolvedAffParent) {
      const normalParent = await resolveNormalReferrerUser(resolvedParentId);
      if (normalParent && normalParent.uid && normalParent.uid !== cleanUid) {
        resolvedParentId = normalParent.uid;
      } else {
        resolvedParentId = "";
      }
    }

    // Prevent self-referral
    if (resolvedParentId === cleanUid) resolvedParentId = "";

    const localUsersNow = getLocalUsersStore();
    const existingLocalUser = localUsersNow[cleanUid] || localUsersNow[cleanUid.toLowerCase()];
    const nowIso = registrationDate || new Date().toISOString();
    const userRecord: Record<string, any> = {
      uid: cleanUid,
      username: cleanUsername || cleanUid,
      ...(phone ? { phone: String(phone).trim() } : {}),
      ...(inviteCode ? { inviteCode: String(inviteCode).trim() } : {}),
      ...(existingLocalUser?.balance === undefined ? { balance: "777.00" } : {}),
      totalDeposited: Number(existingLocalUser?.totalDeposited || 0),
      approvedDepositsCount: Number(existingLocalUser?.approvedDepositsCount || 0),
      rewardTier: (resolvedParentId || resolvedAffParent) ? 1 : Number(existingLocalUser?.rewardTier || 0),
      parentId: existingLocalUser?.parentId || resolvedParentId,
      affiliateParent: existingLocalUser?.affiliateParent || resolvedAffParent,
      referralCode: existingLocalUser?.referralCode || resolvedRefCode,
      registrationDate: existingLocalUser?.registrationDate || nowIso
    };

    saveLocalUserStore(cleanUid, userRecord);
    const idx = cachedUsersList.findIndex(u => u.id === cleanUid || u.uid === cleanUid);
    if (idx !== -1) {
      cachedUsersList[idx] = { ...cachedUsersList[idx], ...userRecord };
    } else {
      cachedUsersList.unshift({ id: cleanUid, ...userRecord });
    }

    let bonusResult: any = { credited: false };
    if (resolvedAffParent) {
      const affObj = findAffiliateByCodeOrUsername(resolvedAffParent) || { username: resolvedAffParent, refCode: buildAffiliateCode(resolvedAffParent) };
      const dash = await computeAffiliateDashboardData(affObj.username);
      saveAffiliateRecord({
        ...affObj,
        totalReferrals: dash.totalReferrals,
        activeReferrals: dash.activeReferrals,
        referredDepositTotal: dash.referredDepositTotal,
        totalEarnings: dash.totalEarnings,
        earnings: dash.totalEarnings,
        withdrawableBalance: dash.withdrawableBalance
      });
    } else if (resolvedParentId || rawRef) {
      bonusResult = await creditNormalUserReferralBonus({
        referredUid: cleanUid,
        referredUsername: cleanUsername,
        referralCodeOrParentId: resolvedParentId || rawRef,
        bonusAmount: 50,
        tier: "signup"
      });
      if (bonusResult?.parentId && !resolvedParentId) {
        resolvedParentId = bonusResult.parentId;
        saveLocalUserStore(cleanUid, { parentId: resolvedParentId, rewardTier: 1 });
      }
    }

    const adminApp = getFirebaseAdmin();
    if (adminApp && Date.now() >= firestoreQuotaExceededUntil) {
      const db = adminApp.firestore();
      db.collection("users").doc(cleanUid).set({
        ...(resolvedAffParent ? { affiliateParent: resolvedAffParent } : {}),
        ...(resolvedParentId ? { parentId: resolvedParentId, rewardTier: 1 } : {}),
        ...(resolvedRefCode ? { referralCode: resolvedRefCode } : {})
      }, { merge: true }).catch(() => {});

      if (resolvedAffParent) {
        const affObj = findAffiliateByCodeOrUsername(resolvedAffParent);
        if (affObj) {
          db.collection("affiliates").doc(affObj.username).set({
            totalReferrals: affObj.totalReferrals || 1
          }, { merge: true }).catch(() => {});
        }
      }
    }

    return res.json({
      success: true,
      affiliateParent: resolvedAffParent,
      parentId: resolvedParentId,
      referralCode: resolvedRefCode,
      referralBonusCredited: Boolean(bonusResult?.credited),
      referralBonusAmount: bonusResult?.credited ? 50 : 0
    });
  } catch (err: any) {
    console.error("Track signup error:", err);
    return res.status(500).json({ success: false, error: err?.message });
  }
});

// Normal user referrals lookup fallback
app.get("/api/user-referrals", requireAuth, async (req: any, res) => {
  try {
    const uid = String(req.query.uid || req.auth.uid || "").trim();
    const username = String(req.query.username || "").trim().toLowerCase();
    if (!uid && !username) {
      return res.json({ success: true, referrals: [] });
    }
    if (!isOwnedByAuth(req.auth, uid, username)) {
      return res.status(403).json({ success: false, error: "Forbidden", referrals: [] });
    }
    const store = getLocalUsersStore();
    const seen = new Set<string>();
    const list: any[] = [];
    const addIfMatch = (u: any, fallbackId?: string) => {
      if (!u) return;
      const uUid = String(u.uid || u.id || fallbackId || "").trim();
      if (!uUid || uUid === uid || seen.has(uUid)) return;
      const pid = String(u.parentId || "").trim();
      const rc = String(u.referralCode || "").trim().toLowerCase();
      if ((uid && pid === uid) || (username && rc === username)) {
        seen.add(uUid);
        list.push({
          id: uUid,
          uid: uUid,
          username: u.username || uUid,
          totalDeposited: Number(u.totalDeposited || 0),
          registrationDate: u.registrationDate || u.createdAt || ""
        });
      }
    };
    for (const [k, u] of Object.entries<any>(store)) addIfMatch(u, k);
    for (const u of cachedUsersList) addIfMatch(u);
    return res.json({ success: true, referrals: list });
  } catch (err: any) {
    return res.json({ success: false, referrals: [] });
  }
});

// Affiliate Registration Endpoint
app.post("/api/affiliate/register", rateLimitMiddleware("aff_reg", 5, 15 * 60 * 1000), async (req, res) => {
  try {
    const { username, email, phone, password } = req.body || {};
    if (!username || !password || !phone) {
      return res.status(400).json({ success: false, error: "ইউজারনেম, পাসওয়ার্ড এবং ফোন নাম্বার প্রদান করুন।" });
    }
    const cleanUser = String(username).trim();
    if (RESERVED_USERNAMES.has(cleanUser.toLowerCase())) {
      return res.status(400).json({ success: false, error: "এই ইউজারনেমটি সংরক্ষিত। অন্য একটি ইউজারনেম দিন।" });
    }
    const cleanEmail = email ? String(email).trim().toLowerCase() : `${cleanUser.toLowerCase()}@affiliate.sn777.com`;
    let stdPhone = String(phone).replace(/\D/g, "").replace(/^88/, "");
    if (stdPhone.length === 10 && stdPhone.startsWith("1")) {
      stdPhone = "0" + stdPhone;
    }
    const cleanPassword = String(password).trim();
    if (cleanPassword.length < 6 || cleanPassword.length > 128) {
      return res.status(400).json({ success: false, error: "পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।" });
    }

    const existingLocal = findAffiliateByCodeOrUsername(cleanUser);
    if (existingLocal && String(existingLocal.username || "").toLowerCase() === cleanUser.toLowerCase()) {
      return res.status(400).json({ success: false, error: "এই ইউজারনেমটি ইতিমধ্যে ব্যবহৃত হয়েছে। অন্য একটি ইউজারনেম দিন।" });
    }

    const refCode = buildAffiliateCode(cleanUser);
    const hashedPassword = hashAffiliatePassword(cleanPassword);
    const reqHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
    const refLinkHost = reqHost && !reqHost.includes("sn777.site") ? `https://${reqHost}` : "https://sn777.site";

    const affDoc = {
      username: cleanUser,
      email: cleanEmail,
      phone: stdPhone,
      password: hashedPassword,
      role: "affiliate",
      createdAt: new Date().toISOString(),
      refCode,
      earnings: 0,
      totalEarnings: 0,
      withdrawableBalance: 0,
      totalWithdrawn: 0,
      totalReferrals: 0,
      activeReferrals: 0,
      referredDepositTotal: 0,
      commissionRate: 50,
      minWithdraw: 500,
      status: "active",
      refLink: `${refLinkHost}/?ref=${refCode}`,
      withdrawals: [],
      commissions: []
    };

    try {
      const adminApp = getFirebaseAdmin();
      if (adminApp && Date.now() >= firestoreQuotaExceededUntil) {
        const db = adminApp.firestore();
        const existSnap = await db.collection("affiliates").where("username", "==", cleanUser).limit(1).get().catch(() => null);
        if (existSnap && !existSnap.empty) {
          return res.status(400).json({ success: false, error: "এই ইউজারনেমটি ইতিমধ্যে ব্যবহৃত হয়েছে। অন্য একটি ইউজারনেম দিন।" });
        }
        await db.collection("affiliates").doc(cleanUser).set(affDoc, { merge: true }).catch(() => {});
      }
    } catch (dbErr) {
      console.warn("Firestore affiliate save warning:", dbErr);
    }

    saveAffiliateRecord(affDoc);

    const affToken = signAffiliateToken(cleanUser);
    setAffiliateSessionCookie(req, res, affToken);
    const { password: _pw, ...safeAff } = affDoc;
    return res.json({
      success: true,
      message: "এফিলিয়েট একাউন্ট সফলভাবে তৈরি হয়েছে!",
      affToken,
      affiliate: safeAff
    });
  } catch (err: any) {
    console.error("Affiliate register error:", err);
    return res.status(500).json({ success: false, error: err.message || "সার্ভার এরর" });
  }
});

// Affiliate Login Endpoint (strict password verification, zero auto-creation)
app.post("/api/affiliate/login", rateLimitMiddleware("aff_login", 10, 15 * 60 * 1000), async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ success: false, error: "ইউজারনেম এবং পাসওয়ার্ড লিখুন।" });
    }
    const cleanUser = String(username).trim();
    const cleanPassword = String(password).trim();
    const reqHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
    const refLinkHost = reqHost && !reqHost.includes("sn777.site") ? `https://${reqHost}` : "https://sn777.site";

    try {
      const adminApp = getFirebaseAdmin();
      if (adminApp && Date.now() >= firestoreQuotaExceededUntil) {
        const db = adminApp.firestore();
        const doc = await db.collection("affiliates").doc(cleanUser).get().catch(() => null);
        if (doc && doc.exists) {
          const data: any = doc.data() || {};
          if (!data.password || !verifyAffiliatePassword(cleanPassword, String(data.password))) {
            return res.status(401).json({ success: false, error: "ভুল পাসওয়ার্ড! সঠিক পাসওয়ার্ড দিন।" });
          }
          const upgradedPw = String(data.password).startsWith("scrypt:") ? data.password : hashAffiliatePassword(cleanPassword);
          const refCode = data.refCode || buildAffiliateCode(cleanUser);
          const { password: _pw, ...safeData } = data;
          const normalized = {
            ...safeData,
            refCode,
            refLink: `${refLinkHost}/?ref=${refCode}`
          };
          saveAffiliateRecord({ ...data, password: upgradedPw, username: data.username || cleanUser, refCode });
          const affToken = signAffiliateToken(normalized.username || cleanUser);
          setAffiliateSessionCookie(req, res, affToken);
          return res.json({ success: true, affToken, affiliate: normalized });
        }
      }
    } catch (e) {}

    const localAff = findAffiliateByCodeOrUsername(cleanUser);
    if (localAff && String(localAff.username || "").toLowerCase() === cleanUser.toLowerCase()) {
      if (!localAff.password || !verifyAffiliatePassword(cleanPassword, String(localAff.password))) {
        return res.status(401).json({ success: false, error: "ভুল পাসওয়ার্ড! সঠিক পাসওয়ার্ড দিন।" });
      }
      if (!String(localAff.password).startsWith("scrypt:")) {
        saveAffiliateRecord({ ...localAff, password: hashAffiliatePassword(cleanPassword) });
      }
      const affToken = signAffiliateToken(localAff.username || cleanUser);
      setAffiliateSessionCookie(req, res, affToken);
      const { password: _pw, ...safeMem } = localAff;
      return res.json({
        success: true,
        affToken,
        affiliate: {
          ...safeMem,
          refLink: `${refLinkHost}/?ref=${safeMem.refCode || buildAffiliateCode(cleanUser)}`
        }
      });
    }

    return res.status(401).json({ success: false, error: "এই ইউজারনেম দিয়ে কোনো এফিলিয়েট একাউন্ট পাওয়া যায়নি!" });
  } catch (err: any) {
    console.error("Affiliate login error:", err);
    return res.status(500).json({ success: false, error: err.message || "লগইন ব্যর্থ হয়েছে" });
  }
});

app.post("/api/affiliate/logout", (req, res) => {
  clearAffiliateSessionCookie(req, res);
  return res.json({ success: true });
});

// Affiliate Dashboard Summary & Real Referrals/Commissions/Withdrawals
app.get("/api/affiliate/dashboard/:username", requireAffiliateAuth, async (req: any, res) => {
  try {
    const cleanUser = String(req.params.username || "").trim();
    if (!cleanUser) {
      return res.status(400).json({ success: false, error: "Invalid username" });
    }
    if (!req.affAuth?.isAdmin && String(req.affAuth?.username || "").toLowerCase() !== cleanUser.toLowerCase()) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }
    const reqHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
    const originHost = reqHost ? `https://${reqHost}` : "https://sn777.site";
    const dashboard = await computeAffiliateDashboardData(cleanUser, originHost);
    return res.json({
      success: true,
      dashboard
    });
  } catch (err: any) {
    console.error("Affiliate dashboard error:", err);
    return res.status(500).json({ success: false, error: err.message || "ড্যাশবোর্ড তথ্য লোড করা যায়নি" });
  }
});

// Affiliate Change Password Endpoint
app.post("/api/affiliate/change-password", requireAffiliateAuth, async (req: any, res) => {
  try {
    const { username, currentPassword, newPassword } = req.body || {};
    const cleanUser = String(username || "").trim();
    const cleanNew = String(newPassword || "").trim();
    if (!cleanUser || !currentPassword || !cleanNew || cleanNew.length < 6) {
      return res.status(400).json({ success: false, error: "বর্তমান ও নতুন পাসওয়ার্ড (কমপক্ষে ৬ অক্ষর) প্রদান করুন।" });
    }
    if (!req.affAuth?.isAdmin && String(req.affAuth?.username || "").toLowerCase() !== cleanUser.toLowerCase()) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }

    const localAff = findAffiliateByCodeOrUsername(cleanUser);
    if (localAff && localAff.password && !verifyAffiliatePassword(String(currentPassword), String(localAff.password))) {
      return res.status(401).json({ success: false, error: "বর্তমান পাসওয়ার্ডটি সঠিক নয়।" });
    }

    const hashed = hashAffiliatePassword(cleanNew);
    let verifiedInDb = Boolean(localAff && localAff.password);
    try {
      const adminApp = getFirebaseAdmin();
      if (adminApp && Date.now() >= firestoreQuotaExceededUntil) {
        const db = adminApp.firestore();
        const docRef = db.collection("affiliates").doc(cleanUser);
        const snap = await docRef.get().catch(() => null);
        if (snap && snap.exists) {
          const data: any = snap.data();
          if (!data?.password || !verifyAffiliatePassword(String(currentPassword), String(data.password))) {
            return res.status(401).json({ success: false, error: "বর্তমান পাসওয়ার্ডটি সঠিক নয়।" });
          }
          verifiedInDb = true;
          await docRef.set({ password: hashed }, { merge: true }).catch(() => {});
        }
      }
    } catch (e) {}

    if (!verifiedInDb) {
      return res.status(401).json({ success: false, error: "বর্তমান পাসওয়ার্ড যাচাই করা যায়নি।" });
    }

    saveAffiliateRecord({ ...(localAff || { username: cleanUser }), password: hashed });

    return res.json({ success: true, message: "পাসওয়ার্ড সফলভাবে পরিবর্তন হয়েছে!" });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message || "সমস্যা হয়েছে" });
  }
});

// Affiliate Withdraw Request Endpoint (atomic lock prevents double-withdraw race)
app.post("/api/affiliate/withdraw", requireAffiliateAuth, async (req: any, res) => {
  try {
    const { username, amount, method, accountNumber } = req.body || {};
    const cleanUser = String(username || "").trim();
    const amt = Number(amount || 0);
    const acc = String(accountNumber || "").trim();
    const mth = String(method || "bKash").trim();

    if (!cleanUser) {
      return res.status(400).json({ success: false, error: "ইউজারনেম পাওয়া যায়নি।" });
    }
    if (!req.affAuth?.isAdmin && String(req.affAuth?.username || "").toLowerCase() !== cleanUser.toLowerCase()) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }
    if (!Number.isFinite(amt) || amt < 500 || amt > 500000) {
      return res.status(400).json({ success: false, error: "সর্বনিম্ন উইথড্র পরিমাণ ৳500.00।" });
    }
    if (!acc || acc.length < 10) {
      return res.status(400).json({ success: false, error: "সঠিক ওয়ালেট/মোবাইল নাম্বার প্রদান করুন।" });
    }

    const out = await withNexusUserLock(`aff_${cleanUser.toLowerCase()}`, async () => {
      const dash = await computeAffiliateDashboardData(cleanUser);
      if (dash.withdrawableBalance < amt) {
        return { statusCode: 400, body: { success: false, error: "আপনার উত্তোলনযোগ্য ব্যালেন্স পর্যাপ্ত নয়।" } };
      }

      const wdRecord = {
        id: "aff_wd_" + Date.now(),
        affiliateUsername: cleanUser,
        amount: amt,
        method: mth,
        accountNumber: acc,
        status: "pending",
        date: new Date().toISOString()
      };

      try {
        const adminApp = getFirebaseAdmin();
        if (adminApp && Date.now() >= firestoreQuotaExceededUntil) {
          const db = adminApp.firestore();
          const docRef = db.collection("affiliates").doc(cleanUser);
          await db.collection("affiliate_withdrawals").doc(wdRecord.id).set(wdRecord).catch(() => {});
          await docRef.set({
            totalWithdrawn: dash.totalWithdrawn + amt,
            withdrawableBalance: Math.max(0, dash.withdrawableBalance - amt)
          }, { merge: true }).catch(() => {});
        }
      } catch (e) {}

      const localAff = findAffiliateByCodeOrUsername(cleanUser) || { username: cleanUser };
      saveAffiliateRecord({
        ...localAff,
        totalWithdrawn: dash.totalWithdrawn + amt,
        withdrawableBalance: Math.max(0, dash.withdrawableBalance - amt),
        withdrawals: [wdRecord, ...(Array.isArray(localAff.withdrawals) ? localAff.withdrawals : [])]
      });

      return { statusCode: 200, body: { success: true, message: "উইথড্র রিকোয়েস্ট সফলভাবে জমা হয়েছে!", withdrawal: wdRecord } };
    });

    return res.status(out.statusCode).json(out.body);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message || "উইথড্র করা যায়নি" });
  }
});

app.post("/api/user-presence", requireAuth, async (req: any, res) => {
  try {
    let bodyObj: any = req.body;
    if (typeof bodyObj === "string") {
      try { bodyObj = JSON.parse(bodyObj); } catch (e) { bodyObj = {}; }
    }
    const { uid: rawBodyUid, username, isOnline, lastActiveTime, deviceId, deviceInfo, phone, email, inviteCode, referralEarnings, totalReferrals, parentId, rewardTier } = bodyObj || {};
    const uid = req.auth.isAdmin && rawBodyUid ? String(rawBodyUid).trim() : req.auth.uid;
    if (!uid) return res.json({ success: false, error: "Missing uid" });
    if (rawBodyUid && !isOwnedByAuth(req.auth, String(rawBodyUid))) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }

    const now = Date.now();
    const clientTs = lastActiveTime ? Number(lastActiveTime) : now;
    const online = isOnline !== false && isOnline !== "false" && isOnline !== 0;

    let resolvedUsername = username;
    if (!resolvedUsername || resolvedUsername === "User" || resolvedUsername === "Unknown") {
      if (email && email.includes("@")) {
        resolvedUsername = email.split("@")[0];
      }
    }

    const storePre = getLocalUsersStore();
    const exPre = storePre[uid] || storePre[uid.toLowerCase()] || {};

    const existing = onlineUsersTracker.get(uid) || { uid, username: resolvedUsername || exPre?.username || "User", lastActiveTime: 0, isOnline: false };
    const nextRecord: UserPresenceRecord = {
      ...existing,
      uid,
      username: (resolvedUsername && resolvedUsername !== "User" && resolvedUsername !== "ব্যবহারকারী") ? resolvedUsername : (existing.username || exPre?.username || "User"),
      lastActiveTime: online ? Math.max(now, clientTs) : now,
      isOnline: online,
      ...(deviceId ? { deviceId } : {}),
      ...(deviceInfo ? { deviceInfo } : {}),
      ...(phone ? { phone } : {}),
      ...(exPre?.balance !== undefined ? { balance: String(exPre.balance) } : {})
    };
    onlineUsersTracker.set(uid, nextRecord);

    const cachedIdx = cachedUsersList.findIndex(u => u.id === uid || u.uid === uid);
    if (cachedIdx >= 0) {
      cachedUsersList[cachedIdx] = {
        ...cachedUsersList[cachedIdx],
        isOnline: online,
        lastActiveTime: nextRecord.lastActiveTime,
        ...(nextRecord.deviceId ? { deviceId: nextRecord.deviceId } : {}),
        ...(nextRecord.deviceInfo ? { deviceInfo: nextRecord.deviceInfo } : {})
      };
    }

    if ((resolvedUsername && resolvedUsername !== "User" && resolvedUsername !== "ব্যবহারকারী") || inviteCode || deviceInfo || deviceId) {
      const store = getLocalUsersStore();
      const exLocal = store[uid] || {};
      const mergedEarn = Math.max(Number(exLocal.referralEarnings || 0), Number(referralEarnings || 0));
      const mergedRefs = Math.max(Number(exLocal.totalReferrals || 0), Number(totalReferrals || 0));
      saveLocalUserStore(uid, {
        ...(resolvedUsername && resolvedUsername !== "User" && resolvedUsername !== "ব্যবহারকারী" ? { username: String(resolvedUsername).trim() } : {}),
        ...(inviteCode && !exLocal.inviteCode ? { inviteCode: String(inviteCode).trim() } : {}),
        ...(phone ? { phone: String(phone).trim() } : {}),
        ...(deviceId ? { deviceId: String(deviceId).trim() } : {}),
        ...(deviceInfo ? { deviceInfo: String(deviceInfo).trim() } : {}),
        ...(parentId && !exLocal.parentId ? { parentId: String(parentId).trim() } : {}),
        ...(rewardTier !== undefined && req.auth.isAdmin ? { rewardTier: Math.max(Number(exLocal.rewardTier || 0), Number(rewardTier || 0)) } : {}),
        ...(req.auth.isAdmin && mergedEarn > 0 ? { referralEarnings: mergedEarn } : {}),
        ...(req.auth.isAdmin && mergedRefs > 0 ? { totalReferrals: mergedRefs } : {})
      });
    }

    broadcastPresenceEvent({
      type: "presence",
      user: {
        ...nextRecord,
        id: uid,
        uid,
        isOnline: online,
        lastActiveTime: nextRecord.lastActiveTime
      },
      onlineCount: getOnlineUsersCount(),
      ts: now
    });

    // Presence is tracked in memory + local store + SSE; zero Firestore writes on heartbeats!
    return res.json({
      success: true,
      uid,
      isOnline: online,
      onlineCount: getOnlineUsersCount()
    });
  } catch (e: any) {
    return res.json({ success: false, error: e.message });
  }
});

// Sync live user balance & profile rewards (strictly authenticated; non-admins cannot perform admin/arbitrary balance overrides)
app.post("/api/sync-balance", requireAuth, async (req: any, res) => {
  try {
    const { uid, username, phone, balance, usdBalance, source, skipFirestore, points, dailyStreak, promoRedeemed, voucherRedeemed, voucherVipRedeemed } = req.body || {};
    const cleanUid = String(req.auth.isAdmin && uid ? uid : req.auth.uid).trim();
    if (!cleanUid || isGenericUid(cleanUid)) {
      return res.status(400).json({ success: false, error: "Invalid uid" });
    }
    if (uid && !isOwnedByAuth(req.auth, String(uid))) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }
    const cleanSource = String(source || "profile").trim().toLowerCase();
    if (!req.auth.isAdmin && (cleanSource === "admin" || cleanSource === "bigbang")) {
      return res.status(403).json({ success: false, error: "Forbidden balance sync source" });
    }

    const numBal = parseBalNum(balance);
    if (numBal === null) {
      return res.status(400).json({ success: false, error: "Invalid balance" });
    }

    const storeNow = getLocalUsersStore();
    const prevRec = storeNow[cleanUid] || storeNow[cleanUid.toLowerCase()] || (username ? storeNow[String(username).toLowerCase()] : null);
    const prevNexusTs = Number(prevRec?.lastNexusTxAt || 0);
    const hasRecentServerGameTx = Boolean(prevNexusTs && (Date.now() - prevNexusTs < 300000));
    const prevLocalBal = getLocalUserBalanceExact(cleanUid);

    // Never let client non-admin echoes inflate balance beyond safe reward thresholds
    if (!req.auth.isAdmin && prevLocalBal !== null && numBal > prevLocalBal) {
      const allowedRewards = new Set(["vip", "streak", "promo"]);
      if (!allowedRewards.has(cleanSource)) {
        return res.json({
          success: true,
          uid: cleanUid,
          preserved: true,
          balance: prevLocalBal.toFixed(2)
        });
      }
      const delta = numBal - prevLocalBal;
      if (delta > 1000 || (cleanSource === "promo" && prevRec?.promoRedeemed === true)) {
        return res.status(400).json({ success: false, error: "Invalid or already claimed reward adjustment" });
      }
    }

    // Never let stale client "game" / "firestore" / "profile" echoes overwrite a recent BigBang/Nexus server transaction
    if (cleanSource !== "bigbang" && (cleanSource === "game" || cleanSource === "firestore" || cleanSource === "profile") && hasRecentServerGameTx && prevLocalBal !== null) {
      return res.json({
        success: true,
        uid: cleanUid,
        preserved: true,
        balance: prevLocalBal.toFixed(2)
      });
    }

    // Guard: profile syncs must never zero out an existing positive local balance (BigBang callbacks can reach 0)
    const isUnsafeZeroProfileDrop = (numBal === 0 && prevLocalBal !== null && prevLocalBal > 0 && (!cleanSource || cleanSource === "profile"));
    const forceSet = !isUnsafeZeroProfileDrop && ((req.auth.isAdmin && (cleanSource === "bigbang" || cleanSource === "admin")) || cleanSource === "vip" || cleanSource === "streak" || cleanSource === "promo" || cleanSource === "game");
    const safeTargetBal = isUnsafeZeroProfileDrop ? prevLocalBal! : numBal;
    const auditNote = cleanSource && cleanSource !== "profile" ? `ব্যালেন্স আপডেট (${cleanSource})` : undefined;
    const updated = updateLocalUserBalance(cleanUid, safeTargetBal, 0, forceSet, auditNote);

    const extraFields: Record<string, any> = {};
    if (points !== undefined) extraFields.points = Number(points) || 0;
    if (dailyStreak !== undefined) extraFields.dailyStreak = dailyStreak;
    if (promoRedeemed !== undefined) extraFields.promoRedeemed = Boolean(promoRedeemed);
    if (voucherRedeemed !== undefined) extraFields.voucherRedeemed = Boolean(voucherRedeemed);
    if (voucherVipRedeemed !== undefined) extraFields.voucherVipRedeemed = Boolean(voucherVipRedeemed);

    const syncNowIso = new Date().toISOString();
    if (forceSet || Object.keys(extraFields).length > 0 || (username && username !== "User" && username !== "ব্যবহারকারী")) {
      saveLocalUserStore(cleanUid, {
        ...(username && username !== "User" && username !== "ব্যবহারকারী" ? { username: String(username).trim() } : {}),
        ...(phone ? { phone: String(phone).trim() } : {}),
        ...extraFields,
        balance: updated?.balance || safeTargetBal.toFixed(2),
        ...(forceSet ? {
          _forceBalance: true,
          balanceUpdatedAt: syncNowIso,
          ...(cleanSource !== "game" && cleanSource !== "firestore" ? { lastNexusTxAt: Date.now() } : {})
        } : {})
      });
    }

    const bbKeys = [cleanUid, `sn_${cleanUid}`, username ? String(username).trim() : "", username ? `sn_${String(username).trim()}` : ""].filter(Boolean);
    if (req.auth.isAdmin && cleanSource === "bigbang") {
      const bdtPerUsd = getBigBangBdtPerUsd();
      const usdVal = Number.isFinite(Number(usdBalance)) ? Number(Number(usdBalance).toFixed(2)) : bdtToUsd(safeTargetBal, bdtPerUsd);
      const bbRecord: BigBangSandboxWalletRecord = {
        usdBalance: usdVal,
        lastSeededBdt: Number(safeTargetBal.toFixed(2)),
        updatedAt: syncNowIso
      };
      for (const bk of bbKeys) {
        bigbangSandboxWallets.set(bk, bbRecord);
      }
      saveBigBangSandboxWallets();
    } else if (forceSet && (cleanSource === "admin" || cleanSource === "vip" || cleanSource === "streak" || cleanSource === "promo")) {
      const bdtPerUsd = getBigBangBdtPerUsd();
      const nextUsd = bdtToUsd(safeTargetBal, bdtPerUsd);
      let bbTouched = false;
      for (const bk of bbKeys) {
        if (bigbangSandboxWallets.has(bk)) {
          bigbangSandboxWallets.set(bk, {
            usdBalance: nextUsd,
            lastSeededBdt: Number(safeTargetBal.toFixed(2)),
            updatedAt: syncNowIso
          });
          bbTouched = true;
        }
      }
      if (bbTouched) saveBigBangSandboxWallets();
    }

    if (!skipFirestore && (Object.keys(extraFields).length > 0 || cleanSource === "vip" || cleanSource === "streak" || cleanSource === "promo" || cleanSource === "game" || cleanSource === "bigbang" || (req.auth.isAdmin && cleanSource === "admin"))) {
      const finalBalStr = updated?.balance || safeTargetBal.toFixed(2);
      const fsPayload: Record<string, any> = {
        balance: finalBalStr,
        userBalance: finalBalStr,
        mainBalance: finalBalStr,
        ...extraFields,
        balanceUpdatedAt: syncNowIso,
        updatedAt: syncNowIso,
        ...(cleanSource === "bigbang" ? { lastGameActivity: syncNowIso } : {})
      };
      safeFirestoreSet("users", cleanUid, fsPayload).catch(() => {});
      if (cleanSource === "bigbang" || (req.auth.isAdmin && cleanSource === "admin")) {
        firestoreRestPatch("users", cleanUid, { balance: fsPayload.balance, userBalance: fsPayload.balance, mainBalance: fsPayload.balance, balanceUpdatedAt: syncNowIso, ...(cleanSource === "bigbang" ? { lastGameActivity: syncNowIso } : {}), updatedAt: syncNowIso }, DEFAULT_FS_DB_ID).catch(() => {});
      }
    }

    return res.json({
      success: true,
      uid: cleanUid,
      balance: updated?.balance || safeTargetBal.toFixed(2)
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Server-resilient Withdrawal endpoint (Authenticated + Atomic Lock + Server-Authoritative Balance)
app.post("/api/user-withdraw", requireAuth, async (req: any, res) => {
  try {
    const { uid, username, amount, method, bankName, accountHolder, accountNumber, phone, serialNo } = req.body || {};
    const authToken = req.auth.rawToken || "";
    const cleanUid = String(req.auth.isAdmin && uid ? uid : req.auth.uid).trim();
    const wthAmt = Number(amount || 0);
    if (!cleanUid || isGenericUid(cleanUid)) {
      return res.status(400).json({ success: false, error: "অনুগ্রহ করে প্রথমে লগইন করুন।" });
    }
    if (uid && !isOwnedByAuth(req.auth, String(uid))) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }
    if (!Number.isFinite(wthAmt) || wthAmt < 1000 || wthAmt > 25000) {
      return res.status(400).json({ success: false, error: wthAmt < 1000 ? "সর্বনিম্ন উইথড্র ১,০০০ টাকা।" : "সর্বোচ্চ ২৫,০০০ টাকা পর্যন্ত উত্তোলন করা যাবে।" });
    }

    const out = await withNexusUserLock(`wth_${cleanUid}`, async () => {
      // 1. Check pending withdrawal in local store + Firestore (if quota clear)
      const localList = getLocalTransactions();
      const hasLocalPending = localList.some((t: any) =>
        (t.uid === cleanUid || (username && t.username && String(t.username).toLowerCase() === String(username).toLowerCase())) &&
        (t.type === "withdraw" || !!t.withdrawNo) &&
        (t.status === "pending" || t.status === "processing")
      );
      if (hasLocalPending) {
        return { statusCode: 400, body: { success: false, error: "আপনার একটি উইথড্র রিকোয়েস্ট পেন্ডিং আছে। সেটি সফল বা রিজেক্ট না হওয়া পর্যন্ত নতুন রিকোয়েস্ট দেওয়া যাবে না।" } };
      }

      const db = getFirestoreDb();
      let fsUserData: any = null;
      if (Date.now() >= firestoreQuotaExceededUntil) {
        try {
          if (db) {
            const wSnap = await Promise.race([
              db.collection("withdrawals").where("uid", "==", cleanUid).where("status", "==", "pending").limit(1).get(),
              new Promise<any>((_, r) => setTimeout(() => r(new Error("timeout")), 1500))
            ]).catch(() => null);
            if (wSnap && !wSnap.empty) {
              return { statusCode: 400, body: { success: false, error: "আপনার একটি উইথড্র রিকোয়েস্ট পেন্ডিং আছে। সেটি সফল বা রিজেক্ট না হওয়া পর্যন্ত নতুন রিকোয়েস্ট দেওয়া যাবে না।" } };
            }
            const uSnap = await Promise.race([
              db.collection("users").doc(cleanUid).get(),
              new Promise<any>((_, r) => setTimeout(() => r(new Error("timeout")), 1500))
            ]).catch(() => null);
            if (uSnap && uSnap.exists) fsUserData = uSnap.data();
          }
          if (!fsUserData) {
            fsUserData = await firestoreRestGet("users", cleanUid, DEFAULT_FS_DB_ID, authToken).catch(() => null);
          }
        } catch (e: any) {
          if (isFirestoreQuotaError(e)) markFirestoreQuotaBlocked(e);
        }
      }

      // 2. Resolve authoritative user balance & deposit qualification (NEVER trust client fallback numbers!)
      const localStore = getLocalUsersStore();
      const cleanUnameLower = username ? String(username).trim().toLowerCase() : "";
      const localUser = localStore[cleanUid] || (cleanUnameLower ? localStore[cleanUnameLower] : null) || null;
      const stats = recalculateUserDepositStats(cleanUid);
      const localBal = getLocalUserBalanceExact(cleanUid) ?? (cleanUnameLower ? getLocalUserBalanceExact(cleanUnameLower) : null);
      const fsBal = fsUserData ? parseBalNum(fsUserData.balance) : null;

      const bdtPerUsd = getBigBangBdtPerUsd();
      const resolvedUser = String(username || fsUserData?.username || localUser?.username || "User");
      const bbLookupKeys = [cleanUid, `sn_${cleanUid}`, resolvedUser, `sn_${resolvedUser}`].filter(Boolean);
      let bbBal: number | null = null;
      let bbTs = 0;
      for (const bk of bbLookupKeys) {
        const w = bigbangSandboxWallets.get(bk);
        if (w && Number.isFinite(Number(w.usdBalance))) {
          const bbMatchesSeed = Math.abs(Number(w.usdBalance) - bdtToUsd(w.lastSeededBdt, bdtPerUsd)) < 0.005;
          bbBal = bbMatchesSeed ? Number(w.lastSeededBdt) : Math.round(Number(w.usdBalance) * bdtPerUsd * 100) / 100;
          bbTs = Date.parse(String(w.updatedAt || "")) || 0;
          break;
        }
      }
      const localTxTs = getDocBalanceTs(localUser);
      const fsTs = getDocBalanceTs(fsUserData);

      const authoritativeKnown = (fsBal !== null) || (localBal !== null) || (bbBal !== null);
      let curBal = 0;
      if (bbBal !== null && bbTs > localTxTs + 50 && bbTs >= fsTs) {
        curBal = bbBal;
      } else if (fsBal !== null && (localBal === null || (fsTs > 0 && fsTs > localTxTs))) {
        curBal = fsBal;
      } else if (localBal !== null) {
        curBal = localBal;
      } else if (fsBal !== null) {
        curBal = fsBal;
      }

      const totalDep = Math.max(stats.totalDeposited, Number(fsUserData?.totalDeposited || 0), Number(localUser?.totalDeposited || 0));
      const appCount = Math.max(stats.approvedDepositsCount, Number(fsUserData?.approvedDepositsCount || 0), Number(localUser?.approvedDepositsCount || 0));
      const withdrawEnabled = Boolean(fsUserData?.withdrawEnabled || localUser?.withdrawEnabled || (appCount >= 1 && totalDep >= 550) || totalDep >= 550);

      if (!withdrawEnabled) {
        return { statusCode: 400, body: { success: false, requiresDeposit: true, depositStage: (appCount === 0 && totalDep === 0) ? "FIRST" : "SECOND", error: "উইথড্র চালু করতে কমপক্ষে ৫৫০ টাকা ডিপোজিট থাকতে হবে।" } };
      }
      if (wthAmt > curBal) {
        return { statusCode: 400, body: { success: false, error: "আপনার পর্যাপ্ত পরিমাণ ব্যালেন্স নেই" } };
      }

      const newBalNum = Math.max(0, Number((curBal - wthAmt).toFixed(2)));
      const newBalStr = newBalNum.toFixed(2);
      const nowIso = new Date().toISOString();
      const wthId = `withdraw_${Date.now()}`;
      const resolvedSerial = Number(serialNo || 100);
      const cleanMethod = String(bankName || method || "Nagad");

      updateLocalUserBalance(cleanUid, newBalStr, 0, true, `উইথড্র রিকোয়েস্ট -৳${wthAmt} (${wthId})`);
      saveLocalUserStore(cleanUid, {
        username: resolvedUser,
        balance: newBalStr,
        userBalance: newBalStr,
        mainBalance: newBalStr,
        _forceBalance: true,
        lastNexusTxAt: Date.now(),
        updatedAt: nowIso,
        withdrawEnabled: true
      });

      // Keep active BigBang sandbox wallets aligned with post-withdraw balance
      let bbUpdated = false;
      const nextBbUsd = bdtToUsd(newBalNum, bdtPerUsd);
      for (const bk of bbLookupKeys) {
        if (bigbangSandboxWallets.has(bk)) {
          bigbangSandboxWallets.set(bk, {
            usdBalance: nextBbUsd,
            lastSeededBdt: newBalNum,
            updatedAt: nowIso
          });
          bbUpdated = true;
        }
      }
      if (bbUpdated) saveBigBangSandboxWallets();

      const cachedU = cachedUsersList.find((u: any) => u.id === cleanUid || u.uid === cleanUid);
      if (cachedU) {
        cachedU.balance = newBalStr;
        cachedU.userBalance = newBalStr;
        cachedU.mainBalance = newBalStr;
        cachedU.updatedAt = nowIso;
      }
      const trackedU = onlineUsersTracker.get(cleanUid);
      if (trackedU) {
        trackedU.balance = newBalStr;
        onlineUsersTracker.set(cleanUid, trackedU);
      }

      if (authoritativeKnown) {
        const wthBalPatch = { balance: newBalStr, userBalance: newBalStr, mainBalance: newBalStr, balanceUpdatedAt: nowIso, updatedAt: nowIso };
        await Promise.allSettled([
          safeFirestoreSet("users", cleanUid, wthBalPatch),
          firestoreRestPatch("users", cleanUid, wthBalPatch, DEFAULT_FS_DB_ID, authToken),
          CUSTOM_FS_DB_ID !== DEFAULT_FS_DB_ID ? firestoreRestPatch("users", cleanUid, wthBalPatch, CUSTOM_FS_DB_ID, authToken) : Promise.resolve(false)
        ]);
      } else {
        await safeFirestoreSet("users", cleanUid, { __deltaBalance: -wthAmt, balanceUpdatedAt: nowIso, updatedAt: nowIso });
      }

      const wthDoc = {
        id: wthId,
        order_no: wthId,
        withdrawNo: wthId,
        serialNo: resolvedSerial,
        uid: cleanUid,
        username: resolvedUser,
        phone: String(phone || accountNumber || ""),
        bankName: cleanMethod,
        accountHolder: String(accountHolder || resolvedUser),
        accountNumber: String(accountNumber || phone || ""),
        amount: wthAmt,
        displayAmount: wthAmt,
        method: cleanMethod,
        paymentMethod: cleanMethod,
        type: "withdraw",
        status: "pending",
        refunded: false,
        timestamp: nowIso,
        createdAt: nowIso,
        description: "উইথড্র রিকোয়েস্ট (প্রসেসিং হচ্ছে)"
      };

      saveLocalTransaction(wthDoc);
      await Promise.allSettled([
        safeFirestoreSet("withdrawals", wthId, wthDoc),
        safeFirestoreSet("transactions", wthId, wthDoc),
        firestoreRestPatch("withdrawals", wthId, wthDoc, DEFAULT_FS_DB_ID, authToken),
        firestoreRestPatch("transactions", wthId, wthDoc, DEFAULT_FS_DB_ID, authToken)
      ]);

      return { statusCode: 200, body: { success: true, newBalance: newBalStr, withdraw: wthDoc } };
    });

    return res.status(out.statusCode).json(out.body);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "উইথড্র রিকোয়েস্ট প্রক্রিয়ায় সমস্যা হয়েছে।" });
  }
});

// Confirm that client safely applied a pre-approved deposit credit
app.post("/api/confirm-client-credit", requireAuth, async (req: any, res) => {
  try {
    const { order_no, uid } = req.body || {};
    const cleanOrderNo = String(order_no || "").trim();
    const cleanUid = String(req.auth.isAdmin && uid ? uid : req.auth.uid).trim();
    if (!cleanOrderNo) {
      return res.status(400).json({ success: false, error: "Missing order_no" });
    }
    if (uid && !isOwnedByAuth(req.auth, String(uid))) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }

    const localList = getLocalTransactions();
    const existing = localList.find((t: any) => t.id === cleanOrderNo || t.order_no === cleanOrderNo);
    if (!existing || (existing.status !== "approved" && existing.status !== "success" && existing.credited !== true)) {
      return res.status(400).json({ success: false, error: "Transaction is not approved yet" });
    }
    if (existing.uid && !isOwnedByAuth(req.auth, String(existing.uid))) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }

    const nowIso = new Date().toISOString();
    saveLocalTransaction({
      ...existing,
      id: cleanOrderNo,
      order_no: cleanOrderNo,
      ...(cleanUid ? { uid: cleanUid, creditedUid: cleanUid } : {}),
      clientCreditApplied: true,
      serverBalanceUpdated: true,
      needsClientCredit: false,
      updatedAt: nowIso
    });

    const patchFields: Record<string, any> = {
      balanceCredited: true,
      clientCreditApplied: true,
      serverBalanceUpdated: true,
      needsClientCredit: false,
      updatedAt: nowIso
    };
    Promise.allSettled([
      firestoreRestPatch("deposits", cleanOrderNo, patchFields, DEFAULT_FS_DB_ID),
      firestoreRestPatch("deposits", cleanOrderNo, patchFields, CUSTOM_FS_DB_ID),
      firestoreRestPatch("transactions", cleanOrderNo, patchFields, DEFAULT_FS_DB_ID),
      firestoreRestPatch("transactions", cleanOrderNo, patchFields, CUSTOM_FS_DB_ID)
    ]).catch(() => {});

    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

let cachedUsersList: any[] = [];
let lastUsersFetch = 0;

app.get("/api/admin/all-users", requireAdmin, async (req, res) => {
  try {
    const now = Date.now();
    const adminApp = getFirebaseAdmin();

    if (adminApp && (now - lastUsersFetch > 300000 || cachedUsersList.length === 0)) {
      if (now >= firestoreQuotaExceededUntil) {
        try {
          const snap = await Promise.race([
            adminApp.firestore().collection("users").limit(500).get(),
            new Promise<any>((_, reject) => setTimeout(() => reject(new Error("firestore timeout")), 6000))
          ]);
          if (snap && snap.docs) {
            cachedUsersList = snap.docs.map((d: any) => ({ id: d.id, uid: d.id, ...d.data() }));
            lastUsersFetch = now;
            mirrorUsersArrayToLocal(cachedUsersList);
          }
        } catch (err: any) {
          if (isFirestoreQuotaError(err)) {
            markFirestoreQuotaBlocked(err);
          }
        }
      }
    }

    const usersMap = new Map<string, any>();
    cachedUsersList.forEach(u => usersMap.set(u.id || u.uid, { ...u }));

    const localStore = getLocalUsersStore();
    for (const [k, v] of Object.entries<any>(localStore)) {
      if (v && (v.uid || v.id)) {
        const uId = String(v.uid || v.id);
        const ex = usersMap.get(uId) || {};
        const exTs = ex.updatedAt ? new Date(ex.updatedAt).getTime() : 0;
        const vTs = v.updatedAt ? new Date(v.updatedAt).getTime() : 0;
        const exNexus = Number(v.lastNexusTxAt || 0);
        const preferLocal = exNexus > exTs || vTs >= exTs || ex.balance === undefined;
        usersMap.set(uId, {
          ...ex,
          ...v,
          ...(preferLocal ? {} : { balance: ex.balance, totalDeposited: ex.totalDeposited ?? v.totalDeposited, approvedDepositsCount: ex.approvedDepositsCount ?? v.approvedDepositsCount }),
          id: uId,
          uid: uId
        });
      }
    }

    for (const [uid, track] of onlineUsersTracker.entries()) {
      const existing = usersMap.get(uid);
      if (!existing) {
        usersMap.set(uid, {
          id: uid,
          uid,
          username: track.username || "User",
          phone: track.phone || "",
          deviceInfo: track.deviceInfo || "",
          balance: track.balance !== undefined ? track.balance : "0.00",
          lastActiveTime: track.lastActiveTime,
          isOnline: track.isOnline
        });
      } else {
        usersMap.set(uid, {
          ...existing,
          deviceInfo: track.deviceInfo || existing.deviceInfo || "",
          deviceId: track.deviceId || existing.deviceId || "",
          phone: existing.phone || track.phone || ""
        });
      }
    }

    const mergedUsers = Array.from(usersMap.values()).map(u => {
      const uId = String(u.id || u.uid);
      const track = onlineUsersTracker.get(uId);
      let lastActiveTime = u.lastActiveTime || 0;
      if (!lastActiveTime && u.lastActive) {
        lastActiveTime = u.lastActive.toDate ? u.lastActive.toDate().getTime() : new Date(u.lastActive).getTime();
      }
      if (track && track.lastActiveTime) {
        lastActiveTime = Math.max(lastActiveTime || 0, track.lastActiveTime);
      }

      const isOnline = track
        ? Boolean(track.isOnline === true && track.lastActiveTime && (now - track.lastActiveTime < PRESENCE_TTL_MS))
        : Boolean(u.isOnline === true && lastActiveTime && (now - lastActiveTime < PRESENCE_TTL_MS));

      let resolvedUsername = u.username;
      if (!resolvedUsername || resolvedUsername === "User" || resolvedUsername === "Unknown") {
        if (track && track.username && track.username !== "User") {
          resolvedUsername = track.username;
        } else if (u.email && u.email.includes("@")) {
          resolvedUsername = u.email.split("@")[0];
        }
      }

      return sanitizeUserForResponse({
        ...u,
        id: uId,
        uid: uId,
        username: resolvedUsername || "User",
        name: u.name || resolvedUsername || "User",
        status: u.status || "active",
        balance: u.balance !== undefined ? u.balance : "0.00",
        phone: u.phone || track?.phone || "",
        lastActiveTime: lastActiveTime || 0,
        isOnline
      });
    });

    mergedUsers.sort((a, b) => {
      if (a.isOnline && !b.isOnline) return -1;
      if (!a.isOnline && b.isOnline) return 1;
      const tA = a.registrationDate ? new Date(a.registrationDate).getTime() : (a.lastActiveTime || 0);
      const tB = b.registrationDate ? new Date(b.registrationDate).getTime() : (b.lastActiveTime || 0);
      return tB - tA;
    });

    return res.json({
      success: true,
      users: mergedUsers,
      total: mergedUsers.length,
      onlineCount: mergedUsers.filter(u => u.isOnline).length
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/toggle-user-status", requireAdmin, async (req, res) => {
  try {
    const { uid, status } = req.body || {};
    const cleanUid = String(uid || "").trim();
    if (!cleanUid || isGenericUid(cleanUid)) {
      return res.status(400).json({ success: false, error: "Invalid uid" });
    }
    const nextStatus = status === "disabled" ? "disabled" : "active";
    const nowIso = new Date().toISOString();
    const patch: Record<string, any> = {
      status: nextStatus,
      isBlocked: nextStatus === "disabled",
      ...(nextStatus === "disabled" ? { disabledAt: nowIso, isOnline: false } : { disabledAt: null })
    };

    saveLocalUserStore(cleanUid, patch);
    const cached = cachedUsersList.find(u => u.id === cleanUid || u.uid === cleanUid);
    if (cached) Object.assign(cached, patch);

    if (nextStatus === "disabled") {
      const tr = onlineUsersTracker.get(cleanUid);
      if (tr) {
        tr.isOnline = false;
        onlineUsersTracker.set(cleanUid, tr);
        broadcastPresenceEvent({
          type: "presence",
          user: { ...tr, id: cleanUid, uid: cleanUid, isOnline: false },
          onlineCount: getOnlineUsersCount(),
          ts: Date.now()
        });
      }
    }

    safeFirestoreSet("users", cleanUid, { ...patch, updatedAt: nowIso }).catch(() => {});
    return res.json({ success: true, uid: cleanUid, status: nextStatus });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/update-user", requireAdmin, async (req, res) => {
  try {
    const { uid, phone, password, balance, totalDeposited, approvedDepositsCount, registrationDate } = req.body || {};
    const cleanUid = String(uid || "").trim();
    if (!cleanUid || isGenericUid(cleanUid)) {
      return res.status(400).json({ success: false, error: "Invalid uid" });
    }

    const nowIso = new Date().toISOString();
    const store = getLocalUsersStore();
    const existing = store[cleanUid] || store[cleanUid.toLowerCase()] || {};
    const prevBal = getLocalUserBalanceExact(cleanUid) ?? parseBalNum(existing.balance) ?? 0;

    const patch: Record<string, any> = { updatedAt: nowIso };
    const cleanPw = password !== undefined ? String(password).trim() : "";
    if (phone !== undefined) patch.phone = String(phone).trim();
    if (cleanPw && cleanPw.length >= 6) patch.passwordHash = hashUserPassword(cleanPw);
    if (totalDeposited !== undefined && totalDeposited !== "") patch.totalDeposited = Number(totalDeposited) || 0;
    if (approvedDepositsCount !== undefined && approvedDepositsCount !== "") {
      patch.approvedDepositsCount = Number(approvedDepositsCount) || 0;
    }
    if (registrationDate !== undefined && String(registrationDate).trim()) {
      patch.registrationDate = String(registrationDate).trim();
    }
    const nextDep = patch.totalDeposited !== undefined ? patch.totalDeposited : Number(existing.totalDeposited || 0);
    const nextCount = patch.approvedDepositsCount !== undefined ? patch.approvedDepositsCount : Number(existing.approvedDepositsCount || 0);
    if (nextDep >= 550 && nextCount >= 1) patch.withdrawEnabled = true;

    const parsedNewBal = parseBalNum(balance);
    if (parsedNewBal !== null) {
      const balStr = parsedNewBal.toFixed(2);
      patch.balance = balStr;
      patch.userBalance = balStr;
      patch.mainBalance = balStr;
      updateLocalUserBalance(cleanUid, balStr, 0, true, `এডমিন এডিট (৳${prevBal.toFixed(2)} -> ৳${balStr})`);
      saveLocalUserStore(cleanUid, { ...patch, _forceBalance: true, lastNexusTxAt: Date.now() });
    } else {
      saveLocalUserStore(cleanUid, patch);
    }

    const cached = cachedUsersList.find(u => u.id === cleanUid || u.uid === cleanUid);
    if (cached) Object.assign(cached, sanitizeUserForResponse(patch));

    if (cleanPw && cleanPw.length >= 6) {
      try {
        const adminApp = getFirebaseAdmin();
        if (adminApp) {
          await adminApp.auth().updateUser(cleanUid, { password: cleanPw }).catch(() => {});
        }
      } catch (e) {}
    }

    safeFirestoreSet("users", cleanUid, sanitizeUserForResponse(patch)).catch(() => {});

    return res.json({
      success: true,
      uid: cleanUid,
      user: sanitizeUserForResponse({ ...(existing || {}), ...patch, id: cleanUid, uid: cleanUid })
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/admin/balance-history", requireAdmin, (req, res) => {
  try {
    const uid = String(req.query.uid || "").trim();
    const username = String(req.query.username || "").trim().toLowerCase();
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || "100"), 10) || 100));
    let logs = getBalanceAuditLog();
    if (uid) {
      logs = logs.filter((l: any) => l.uid === uid);
    } else if (username) {
      logs = logs.filter((l: any) => String(l.username || "").toLowerCase() === username);
    }
    return res.json({ success: true, logs: logs.slice(0, limit), total: logs.length });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Endpoint to fetch user transactions with resilient fallback across transactions, withdrawals, deposits, history
app.get("/api/user-transactions", requireAuth, async (req: any, res) => {
  try {
    const uid = String(req.query.uid || req.auth.uid || "").trim();
    const username = String(req.query.username || "").trim();
    const phone = String(req.query.phone || "").trim();
    if (!uid && !username && !phone) return res.status(400).json({ error: "Missing uid or username" });
    if (!isOwnedByAuth(req.auth, uid, username)) {
      return res.status(403).json({ error: "Forbidden" });
    }

    const localList = getLocalTransactions().filter((t: any) => {
      if (uid && t.uid === uid) return true;
      if (username && t.username && t.username.toLowerCase() === username.toLowerCase()) return true;
      if (phone && (t.phone === phone || t.userPhone === phone || t.accountNumber === phone)) return true;
      return false;
    });

    let firestoreList: any[] = [];
    if (Date.now() >= firestoreQuotaExceededUntil) {
      try {
        const adminApp = getFirebaseAdmin();
        if (adminApp) {
          const db = adminApp.firestore();
          const onErr = (err: any) => {
            if (isFirestoreQuotaError(err)) markFirestoreQuotaBlocked(err);
            return { docs: [] };
          };
          const queries: Promise<any>[] = [];
          if (uid) {
            queries.push(
              db.collection("transactions").where("uid", "==", uid).limit(50).get().catch(onErr),
              db.collection("withdrawals").where("uid", "==", uid).limit(50).get().catch(onErr),
              db.collection("deposits").where("uid", "==", uid).limit(50).get().catch(onErr),
              db.collection("users").doc(uid).collection("history").limit(50).get().catch(onErr)
            );
          }
          if (username) {
            queries.push(
              db.collection("transactions").where("username", "==", username).limit(50).get().catch(onErr),
              db.collection("deposits").where("username", "==", username).limit(50).get().catch(onErr)
            );
          }
          const results = await Promise.race([
            Promise.all(queries),
            new Promise<any[]>((resolve) => setTimeout(() => resolve([]), 1200))
          ]).catch(() => []);
          for (const snap of results) {
            if (snap && snap.docs) {
              snap.docs.forEach((d: any) => {
                const data = d.data();
                const isWth = data.type === "withdraw" || !!data.withdrawNo;
                const isDep = !isWth && (data.type === "deposit" || !!data.depositNo || String(d.id).startsWith("ORD") || String(d.id).startsWith("dep"));
                const safeExtractIso = (val: any) => {
                  if (!val) return null;
                  if (typeof val === "object" && (val.seconds || val._seconds)) {
                    return new Date((val.seconds || val._seconds) * 1000).toISOString();
                  }
                  if (typeof val === "string" || typeof val === "number") {
                    const dt = new Date(val);
                    if (!isNaN(dt.getTime())) return dt.toISOString();
                  }
                  return null;
                };
                const ordMatch = String(d.id || data.order_no || "").match(/ORD(\d{10,14})/i);
                const ordIso = ordMatch ? new Date(parseInt(ordMatch[1], 10)).toISOString() : null;
                const realCreationIso = safeExtractIso(data.createdAt) || safeExtractIso(data.timestamp) || ordIso || new Date().toISOString();

                const txRec = {
                  ...data,
                  id: d.id,
                  type: isWth ? "withdraw" : (isDep ? "deposit" : (data.type || "deposit")),
                  status: data.status || "pending",
                  amount: Number(data.amount || 0),
                  displayAmount: Number(data.amount || 0),
                  method: data.method || data.bankName || data.paymentMethod || (isWth ? "Nagad" : "Bkash"),
                  createdAt: realCreationIso,
                  timestamp: realCreationIso
                };
                firestoreList.push(txRec);
                if (!localList.some((lt: any) => lt.id === txRec.id || lt.order_no === txRec.id)) {
                  saveLocalTransaction(txRec);
                }
              });
            }
          }
        }
      } catch (fbErr: any) {
        if (isFirestoreQuotaError(fbErr)) markFirestoreQuotaBlocked(fbErr);
        console.warn("Error reading from firestore collections:", fbErr);
      }
    }

    const getTxCreationTime = (t: any) => {
      if (!t) return 0;
      const idStr = String(t.id || t.order_no || t.orderId || t.depositNo || t.withdrawNo || "");
      const m = idStr.match(/ORD(\d{10,14})/i);
      if (m && m[1]) {
        const num = parseInt(m[1], 10);
        if (!isNaN(num) && num > 1600000000000 && num < 2500000000000) return num;
      }
      if (t.createdAt) {
        const time = new Date(t.createdAt).getTime();
        if (!isNaN(time) && time > 0) return time;
      }
      if (t.timestamp) {
        const time = new Date(t.timestamp).getTime();
        if (!isNaN(time) && time > 0) return time;
      }
      return 0;
    };

    const map = new Map<string, any>();
    for (const item of [...firestoreList, ...localList]) {
      if (
        (username.toLowerCase() === "sohel168" && item.type === "deposit") ||
        String(item.id || item.order_no || "").includes("1791043130093") ||
        String(item.id || item.order_no || "").includes("1791048421264")
      ) {
        continue;
      }
      const key = String(item.id || item.order_no || item.depositNo || item.withdrawNo || (item.timestamp + "_" + item.amount)).replace(/^ProPay-/i, "");
      const cleanTxId = String(item.transactionId || item.order_no || key).replace(/^ProPay-/i, "");
      const existing = map.get(key);
      if (!existing) {
        map.set(key, { ...item, id: key, transactionId: cleanTxId });
      } else {
        const isRejected = existing.status === "rejected" || existing.status === "cancelled" || existing.status === "failed" || existing.status === 2 ||
                           item.status === "rejected" || item.status === "cancelled" || item.status === "failed" || item.status === 2 ||
                           key.includes("1791043130093");
        const isApproved = !isRejected && (existing.status === "approved" || existing.status === "success" || existing.status === 1 || existing.credited === true ||
                           item.status === "approved" || item.status === "success" || item.status === 1 || item.credited === true);
        const timeExisting = getTxCreationTime(existing);
        const timeItem = getTxCreationTime(item);
        const earliestTime = (timeExisting > 0 && timeItem > 0) ? Math.min(timeExisting, timeItem) : (timeExisting || timeItem || Date.now());
        const earliestIso = new Date(earliestTime).toISOString();

        map.set(key, {
          ...existing,
          ...item,
          id: key,
          transactionId: cleanTxId,
          createdAt: existing.createdAt || item.createdAt || earliestIso,
          timestamp: existing.timestamp || item.timestamp || earliestIso,
          status: isApproved ? "approved" : (isRejected ? "cancelled" : (item.status || existing.status || "pending")),
          credited: isApproved ? true : (item.credited || existing.credited || false)
        });
      }
    }

    const merged = Array.from(map.values()).sort((a, b) => {
      return getTxCreationTime(b) - getTxCreationTime(a);
    });

    return res.json({ transactions: merged });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Persistent Bank Accounts Storage
const BANK_ACCOUNTS_FILE = path.join(appDir, "data", "bank_accounts.json");

function getLocalBankAccounts(): Record<string, any[]> {
  const val = readJsonStoreCached<Record<string, any[]>>(BANK_ACCOUNTS_FILE, {});
  return (val && typeof val === "object" && !Array.isArray(val)) ? val : {};
}

function saveLocalBankAccounts(data: Record<string, any[]>) {
  setJsonStoreCached(BANK_ACCOUNTS_FILE, data, 200);
}

// GET /api/user-bank-accounts
app.get("/api/user-bank-accounts", requireAuth, async (req: any, res) => {
  try {
    const uid = String(req.query.uid || req.query.userId || req.auth.uid || "").trim();
    const username = String(req.query.username || "").trim();
    const phone = String(req.query.phone || "").trim();
    if (!isOwnedByAuth(req.auth, uid, username)) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }

    const localMap = getLocalBankAccounts();
    let accounts: any[] = [];

    // 1. Check local file store first (instant)
    if (uid && localMap[uid]) accounts = localMap[uid];
    else if (username && localMap[username]) accounts = localMap[username];
    else if (phone && localMap[phone]) accounts = localMap[phone];

    // 2. Check Firestore with 800ms circuit breaker timeout
    try {
      const adminApp = getFirebaseAdmin();
      if (adminApp && Date.now() >= firestoreQuotaExceededUntil) {
        const db = adminApp.firestore();
        let firestoreAccounts: any[] = [];

        if (uid) {
          const userDoc = await Promise.race([
            db.collection("users").doc(uid).get(),
            new Promise<any>((_, reject) => setTimeout(() => reject(new Error("timeout")), 800))
          ]).catch(() => null);
          if (userDoc && userDoc.exists && userDoc.data()?.bankAccounts) {
            firestoreAccounts = userDoc.data()?.bankAccounts || [];
          }
        }
        if (firestoreAccounts.length === 0 && username) {
          const snap = await Promise.race([
            db.collection("users").where("username", "==", username).limit(1).get(),
            new Promise<any>((_, reject) => setTimeout(() => reject(new Error("timeout")), 800))
          ]).catch(() => null);
          if (snap && !snap.empty) {
            firestoreAccounts = snap.docs[0].data()?.bankAccounts || [];
          }
        }
        if (firestoreAccounts.length === 0 && (uid || username)) {
          const bankDoc = await Promise.race([
            db.collection("user_bank_accounts").doc(uid || username).get(),
            new Promise<any>((_, reject) => setTimeout(() => reject(new Error("timeout")), 800))
          ]).catch(() => null);
          if (bankDoc && bankDoc.exists && bankDoc.data()?.accounts) {
            firestoreAccounts = bankDoc.data()?.accounts || [];
          }
        }

        if (Array.isArray(firestoreAccounts) && firestoreAccounts.length > 0) {
          // Merge with local accounts
          const map: Record<string, any> = {};
          accounts.forEach((a: any) => { if (a && a.id) map[a.id] = a; });
          firestoreAccounts.forEach((a: any) => { if (a && a.id) map[a.id] = a; });
          accounts = Object.values(map);

          // Update local file cache
          if (uid) localMap[uid] = accounts;
          if (username) localMap[username] = accounts;
          if (phone) localMap[phone] = accounts;
          saveLocalBankAccounts(localMap);
        }
      }
    } catch (e: any) {
      console.warn("Firestore bank account fetch error:", e?.message);
    }

    return res.json({ success: true, accounts });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/user-bank-accounts
app.post("/api/user-bank-accounts", requireAuth, async (req: any, res) => {
  try {
    let body = req.body;
    if (typeof body === "string") {
      try { body = JSON.parse(body); } catch (e) {}
    }
    const uid = String(req.auth.isAdmin && (body.uid || body.userId) ? (body.uid || body.userId) : req.auth.uid).trim();
    const username = String(body.username || "").trim();
    const phone = String(body.phone || "").trim();
    if ((body.uid || body.userId) && !isOwnedByAuth(req.auth, String(body.uid || body.userId), username)) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }
    const action = String(body.action || "save").toLowerCase();
    const incomingAccounts = Array.isArray(body.accounts) ? body.accounts : [];
    const newAccount = body.newAccount || body.account;
    const deletedId = body.deletedId || body.accountId;

    const localMap = getLocalBankAccounts();
    const key = uid || username || phone || "default_user";
    let currentAccounts: any[] = localMap[key] || [];

    if (incomingAccounts.length > 0) {
      currentAccounts = incomingAccounts;
    } else if (action === "delete" && deletedId) {
      currentAccounts = currentAccounts.filter((a: any) => a.id !== deletedId);
    } else if (newAccount && newAccount.id) {
      currentAccounts = [newAccount, ...currentAccounts.filter((a: any) => a.id !== newAccount.id && a.methodId !== newAccount.methodId)];
    }

    // Save to local file store immediately
    if (uid) localMap[uid] = currentAccounts;
    if (username) localMap[username] = currentAccounts;
    if (phone) localMap[phone] = currentAccounts;
    localMap[key] = currentAccounts;
    saveLocalBankAccounts(localMap);

    // Save to Firestore asynchronously in background without blocking response
    try {
      const adminApp = getFirebaseAdmin();
      if (adminApp && Date.now() >= firestoreQuotaExceededUntil) {
        const db = adminApp.firestore();
        if (uid) {
          db.collection("users").doc(uid).set({ bankAccounts: currentAccounts }, { merge: true }).catch(() => {});
          db.collection("user_bank_accounts").doc(uid).set({ accounts: currentAccounts, username, updatedAt: new Date().toISOString() }, { merge: true }).catch(() => {});
        }
        if (username) {
          db.collection("users").where("username", "==", username).limit(1).get().then(snap => {
            if (snap && !snap.empty) {
              snap.docs[0].ref.set({ bankAccounts: currentAccounts }, { merge: true }).catch(() => {});
            }
          }).catch(() => {});
          db.collection("user_bank_accounts").doc(username).set({ accounts: currentAccounts, uid, updatedAt: new Date().toISOString() }, { merge: true }).catch(() => {});
        }
      }
    } catch (e: any) {
      console.warn("Firestore bank account save error:", e?.message);
    }

    return res.json({ success: true, accounts: currentAccounts });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// --- Bet Records Persistent Storage & API ---
const BET_RECORDS_FILE = path.join(process.cwd(), "data", "bet_records_store.json");

function getLocalBetRecords(): Record<string, any[]> {
  try {
    if (fs.existsSync(BET_RECORDS_FILE)) {
      return JSON.parse(fs.readFileSync(BET_RECORDS_FILE, "utf8")) || {};
    }
  } catch (e) {}
  return {};
}

function saveLocalBetRecords(map: Record<string, any[]>) {
  try {
    const dir = path.dirname(BET_RECORDS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(BET_RECORDS_FILE, JSON.stringify(map, null, 2), "utf8");
  } catch (e) {
    console.warn("Failed to save bet records:", e);
  }
}

function normalizeBetRecord(raw: any, uid: string, username: string) {
  const betAmount = Math.max(0, Number(raw?.betAmount ?? raw?.amount ?? 0) || 0);
  const winAmount = Math.max(0, Number(raw?.winAmount ?? raw?.win ?? 0) || 0);
  const profit = Number((winAmount - betAmount).toFixed(2));
  const status = raw?.status === "win" || winAmount > 0 ? "win" : "lose";
  const ts = raw?.timestamp || new Date().toISOString();
  return {
    id: String(raw?.id || `BET${Date.now()}_${Math.random().toString(36).slice(2, 7)}`),
    uid: String(raw?.uid || uid || ""),
    username: String(raw?.username || username || ""),
    game: String(raw?.game || "Aviator"),
    betAmount: Number(betAmount.toFixed(2)),
    winAmount: Number(winAmount.toFixed(2)),
    profit,
    multiplier: String(raw?.multiplier || "-"),
    status,
    timestamp: String(ts)
  };
}

function mergeBetRecordLists(...lists: any[][]): any[] {
  const map = new Map<string, any>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || !item.id) continue;
      map.set(String(item.id), { ...(map.get(String(item.id)) || {}), ...item });
    }
  }
  return Array.from(map.values())
    .sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime())
    .slice(0, 200);
}

// GET /api/bet-records
app.get("/api/bet-records", requireAuth, async (req: any, res) => {
  try {
    const uid = String(req.query.uid || req.query.userId || req.auth.uid || "").trim();
    const username = String(req.query.username || "").trim();
    const uKey = username ? username.toLowerCase() : "";
    if (!isOwnedByAuth(req.auth, uid, username)) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }

    const localMap = getLocalBetRecords();
    let records = mergeBetRecordLists(
      uid ? localMap[uid] || [] : [],
      uKey ? localMap[uKey] || [] : []
    );

    try {
      const adminApp = getFirebaseAdmin();
      if (adminApp && uid && Date.now() >= firestoreQuotaExceededUntil) {
        const db = adminApp.firestore();
        const userDoc = await Promise.race([
          db.collection("users").doc(uid).get(),
          new Promise<any>((_, reject) => setTimeout(() => reject(new Error("timeout")), 800))
        ]).catch(() => null);
        if (userDoc && userDoc.exists && Array.isArray(userDoc.data()?.betRecords)) {
          const fsRecords = userDoc.data()!.betRecords.map((r: any) => normalizeBetRecord(r, uid, username));
          records = mergeBetRecordLists(records, fsRecords);
          if (uid) localMap[uid] = records;
          if (uKey) localMap[uKey] = records;
          saveLocalBetRecords(localMap);
        }
      }
    } catch (e: any) {
      console.warn("Firestore bet records fetch error:", e?.message);
    }

    return res.json({ success: true, records });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/bet-records
app.post("/api/bet-records", requireAuth, async (req: any, res) => {
  try {
    let body = req.body;
    if (typeof body === "string") {
      try { body = JSON.parse(body); } catch (e) {}
    }
    const uid = String(req.auth.isAdmin && (body?.uid || body?.userId) ? (body.uid || body.userId) : req.auth.uid).trim();
    const username = String(body?.username || "").trim();
    const uKey = username ? username.toLowerCase() : "";
    const key = uid || uKey;
    if (!key) {
      return res.status(400).json({ success: false, error: "Missing uid or username" });
    }
    if ((body?.uid || body?.userId) && !isOwnedByAuth(req.auth, String(body.uid || body.userId), username)) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }

    const incomingRaw = Array.isArray(body?.records) ? body.records : (body?.record ? [body.record] : []);
    const incoming = incomingRaw.map((r: any) => normalizeBetRecord(r, uid, username));

    const localMap = getLocalBetRecords();
    const merged = mergeBetRecordLists(
      incoming,
      uid ? localMap[uid] || [] : [],
      uKey ? localMap[uKey] || [] : []
    );

    if (uid) localMap[uid] = merged;
    if (uKey) localMap[uKey] = merged;
    saveLocalBetRecords(localMap);

    try {
      const adminApp = getFirebaseAdmin();
      if (adminApp && uid && Date.now() >= firestoreQuotaExceededUntil) {
        const db = adminApp.firestore();
        db.collection("users").doc(uid).set({ betRecords: merged.slice(0, 80) }, { merge: true }).catch(() => {});
      }
    } catch (e: any) {
      console.warn("Firestore bet records save error:", e?.message);
    }

    return res.json({ success: true, record: incoming[0] || null, records: merged });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Update Auth & Firestore Profile Endpoint
app.post("/api/update-auth", requireAuth, async (req: any, res) => {
  try {
    const adminApp = getFirebaseAdmin();
    const { uid: rawUid, newUsername, newPassword, newPhone, name, birthday } = req.body || {};
    const uid = String(req.auth.isAdmin && rawUid ? rawUid : req.auth.uid).trim();

    if (!uid) {
      return res.status(400).json({ error: "Missing uid" });
    }
    if (rawUid && !isOwnedByAuth(req.auth, String(rawUid))) {
      return res.status(403).json({ error: "Forbidden" });
    }

    const authUpdate: any = {};
    const firestoreUpdate: any = {};
    if (name !== undefined) {
      firestoreUpdate.name = String(name).trim().slice(0, 80);
    }
    if (birthday !== undefined) {
      firestoreUpdate.birthday = String(birthday).trim().slice(0, 40);
    }

    // Pre-fetch user baseline from local store first, then Firestore only if quota allows
    const localStore = getLocalUsersStore();
    const localUser = localStore[uid] || {};
    let dbEmail = localUser.email || "";
    let dbUsername = localUser.username || "";
    const db = adminApp.firestore();
    if (Date.now() >= firestoreQuotaExceededUntil && (!dbEmail || !dbUsername)) {
      try {
        const userDoc = await db.collection("users").doc(uid).get();
        if (userDoc.exists) {
          const data = userDoc.data() || {};
          dbEmail = data.email || dbEmail;
          dbUsername = data.username || dbUsername;
        }
      } catch (fsErr: any) {
        if (isFirestoreQuotaError(fsErr)) markFirestoreQuotaBlocked(fsErr);
      }
    }

    if (newUsername) {
      const _uName = String(newUsername).trim();
      if (_uName.length < 3 || _uName.length > 20 || RESERVED_USERNAMES.has(_uName.toLowerCase())) {
        return res.status(400).json({ error: "ইউজারনেম ৩ থেকে ২০ অক্ষরের হতে হবে এবং সংরক্ষিত নাম ব্যবহার করা যাবে না।" });
      }

      authUpdate.email = `${_uName.toLowerCase().replace(/\s+/g, '')}@sn777.com`;
      firestoreUpdate.username = _uName;
      firestoreUpdate.email = authUpdate.email;
    }
    const cleanNewPw = newPassword !== undefined ? String(newPassword).trim() : "";
    if (cleanNewPw) {
      if (cleanNewPw.length < 6 || cleanNewPw.length > 128) {
        return res.status(400).json({ error: "পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।" });
      }
      authUpdate.password = cleanNewPw;
      firestoreUpdate.passwordHash = hashUserPassword(cleanNewPw);
    }
    if (newPhone) {
      let cleanPhone = newPhone.toString().replace(/\D/g, '');
      if (cleanPhone.startsWith("880")) {
        cleanPhone = cleanPhone.slice(3);
      } else if (cleanPhone.startsWith("88")) {
        cleanPhone = cleanPhone.slice(2);
      }
      if (cleanPhone.length === 10 && cleanPhone.startsWith("1")) {
        cleanPhone = "0" + cleanPhone;
      }
      if (cleanPhone.length !== 11 || !/^01[3-9]\d{8}$/.test(cleanPhone)) {
        return res.status(400).json({ error: "দয়া করে সঠিক ১১ সংখ্যার মোবাইল নাম্বার দিন (যেমন: 01XXXXXXXXX)!" });
      }

      for (const [, v] of Object.entries<any>(localStore)) {
        if (v && (v.phone === `+880 ${cleanPhone}` || v.phone === cleanPhone) && v.uid !== uid && v.id !== uid) {
          return res.status(400).json({ error: "এই মোবাইল নাম্বারটি ইতিমধ্যে অন্য একাউন্টে ব্যবহৃত হয়েছে!" });
        }
      }
      if (Date.now() >= firestoreQuotaExceededUntil) {
        try {
          const phoneQuery = await db.collection("users").where("phone", "==", `+880 ${cleanPhone}`).limit(1).get();
          if (!phoneQuery.empty && phoneQuery.docs[0].id !== uid) {
            return res.status(400).json({ error: "এই মোবাইল নাম্বারটি ইতিমধ্যে অন্য একাউন্টে ব্যবহৃত হয়েছে!" });
          }
        } catch (fsErr: any) {
          if (isFirestoreQuotaError(fsErr)) markFirestoreQuotaBlocked(fsErr);
        }
      }

      firestoreUpdate.phone = `+880 ${cleanPhone}`;
    }

    // 1. Update Auth (for password/user existence)
    if (cleanNewPw) {
      let success = false;
      let lastError: any = null;
      for (let i = 0; i < 3; i++) {
        try {
          await adminApp.auth().updateUser(uid, { password: cleanNewPw, disabled: false });
          success = true;
          break;
        } catch (authErr: any) {
          if (authErr.code === 'auth/user-not-found') {
            const targetEmail = dbEmail || authUpdate.email || `${(dbUsername || uid).toLowerCase().replace(/\s+/g, '')}@sn777.com`;
            try {
              await adminApp.auth().createUser({
                uid: uid,
                email: targetEmail,
                password: cleanNewPw,
                disabled: false
              });
              success = true;
              break;
            } catch (createErr: any) {
              if (createErr.code === 'auth/email-already-exists') {
                try {
                  const conflictingUser = await adminApp.auth().getUserByEmail(targetEmail);
                  if (conflictingUser && conflictingUser.uid !== uid) {
                    await adminApp.auth().deleteUser(conflictingUser.uid);
                    await adminApp.auth().createUser({
                      uid: uid,
                      email: targetEmail,
                      password: cleanNewPw,
                      disabled: false
                    });
                    success = true;
                    break;
                  }
                } catch (cleanErr) {}
              }
              lastError = createErr;
            }
          } else {
            lastError = authErr;
          }
          await new Promise(resolve => setTimeout(resolve, 600));
        }
      }
      if (!success) {
        throw lastError;
      }
      await adminApp.auth().revokeRefreshTokens(uid).catch(() => {});
    }

    // Update Auth (other fields like email)
    const otherAuthUpdate: any = { ...authUpdate };
    delete otherAuthUpdate.password;
    if (Object.keys(otherAuthUpdate).length > 0) {
      try {
        await adminApp.auth().updateUser(uid, otherAuthUpdate);
      } catch (authErr: any) {
        if (authErr.code === 'auth/user-not-found') {
          const targetEmail = otherAuthUpdate.email || dbEmail || `${(dbUsername || uid).toLowerCase().replace(/\s+/g, '')}@sn777.com`;
          const targetPassword = cleanNewPw || crypto.randomBytes(16).toString("hex");
          await adminApp.auth().createUser({
            uid: uid,
            email: targetEmail,
            password: targetPassword,
            disabled: false
          });
        } else if (authErr.code === 'auth/email-already-exists') {
          try {
            const conflictingUser = await adminApp.auth().getUserByEmail(otherAuthUpdate.email);
            if (conflictingUser && conflictingUser.uid !== uid) {
              await adminApp.auth().deleteUser(conflictingUser.uid);
              await adminApp.auth().updateUser(uid, otherAuthUpdate);
            }
          } catch (cleanErr) {
            throw authErr;
          }
        } else {
          throw authErr;
        }
      }
    }

    // 2. Update Local User Store + Firestore (never push passwordHash to Firestore)
    if (Object.keys(firestoreUpdate).length > 0) {
      saveLocalUserStore(uid, firestoreUpdate);
      await safeFirestoreSet("users", uid, { ...sanitizeUserForResponse(firestoreUpdate), updatedAt: new Date().toISOString() });
    }

    res.json({ success: true, message: "Profile updated successfully!" });
  } catch (err: any) {
    console.error("Auth update error:", err?.message);
    res.status(500).json({ error: "প্রোফাইল আপডেট করতে ব্যর্থ হয়েছে: " + err.message });
  }
});


// Server-side Telegram Proxy Endpoint for Live Chat (Strictly from Environment Variables)
const SN_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const SN_GROUP_ID = process.env.TELEGRAM_GROUP_ID || "";

// In-memory store for admin replies indexed by userId / username
const userRepliesStore = new Map<string, Array<{ id: number; text: string; time: string }>>();
// Map Telegram sent message_id -> userId/username
const sentMessageToUserMap = new Map<number, { userId: string; username: string }>();
let globalTgOffset = 0;
let lastWebhookCheck = 0;

// Helper function for reliable Telegram API calls with automatic retry
async function safeFetchJsonWithRetry(url: string, options: any = {}, maxRetries = 3) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 12000);
      const response = await fetch(url, { ...options, signal: controller.signal });
      clearTimeout(timeoutId);
      const json = await response.json();
      if (json && json.ok) return json;
      if (attempt === maxRetries) return json || { ok: false, description: "Invalid response from Telegram API" };
    } catch (err: any) {
      if (attempt === maxRetries) {
        return { ok: false, description: err.message || "fetch failed" };
      }
      await new Promise(r => setTimeout(r, 600));
    }
  }
  return { ok: false, description: "Fetch failed after retries" };
}

function storeUserReply(targetKey: string, replyId: number, replyText: string, timeStr: string) {
  if (!targetKey) return;
  const normalizedKey = targetKey.trim().toLowerCase();
  if (!userRepliesStore.has(normalizedKey)) {
    userRepliesStore.set(normalizedKey, []);
  }
  const list = userRepliesStore.get(normalizedKey)!;
  // avoid exact duplicates
  if (!list.some(item => item.id === replyId)) {
    list.push({ id: replyId, text: replyText, time: timeStr });
    if (list.length > 50) list.shift();
    console.log(`[TelegramChat] Stored admin reply for "${normalizedKey}"`);
  }
}

// Background polling of Telegram updates
async function pollTelegramUpdates() {
  if (!SN_BOT_TOKEN || !SN_GROUP_ID) return;
  try {
    const now = Date.now();
    // Periodically ensure no stale webhook is blocking getUpdates
    if (now - lastWebhookCheck > 60000) {
      lastWebhookCheck = now;
      safeFetchJsonWithRetry(`https://api.telegram.org/bot${SN_BOT_TOKEN}/deleteWebhook?drop_pending_updates=false`, { method: "GET" }, 1).catch(() => {});
    }

    const url = `https://api.telegram.org/bot${SN_BOT_TOKEN}/getUpdates?offset=${globalTgOffset + 1}&timeout=2`;
    const res = await safeFetchJsonWithRetry(url, { method: "GET" }, 1).catch(() => null);

    // If 409 conflict with webhook, force delete webhook
    if (res && !res.ok && res.error_code === 409) {
      await safeFetchJsonWithRetry(`https://api.telegram.org/bot${SN_BOT_TOKEN}/deleteWebhook`, { method: "GET" }, 1).catch(() => {});
      return;
    }

    if (res && res.ok && Array.isArray(res.result) && res.result.length > 0) {
      for (const update of res.result) {
        globalTgOffset = update.update_id;
        const msg = update.message;
        if (!msg || !msg.text) continue;

        const msgText = String(msg.text).trim();
        const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        let matchedTarget = false;

        // Method 1: Admin directly "Reply" to the user's message in Telegram
        if (msg.reply_to_message) {
          const repliedMsgId = msg.reply_to_message.message_id;
          const mapped = sentMessageToUserMap.get(repliedMsgId);
          if (mapped) {
            storeUserReply(mapped.userId, update.update_id, msgText, timeStr);
            if (mapped.username && mapped.username !== mapped.userId) {
              storeUserReply(mapped.username, update.update_id, msgText, timeStr);
            }
            matchedTarget = true;
          } else {
            // Check text of replied message for User ID or Name
            const originalText = msg.reply_to_message.text || msg.reply_to_message.caption || "";
            const idMatch = originalText.match(/🆔 User ID:\s*([^\n\r]+)/i);
            const nameMatch = originalText.match(/👤 Name:\s*([^\n\r]+)/i);
            if (idMatch && idMatch[1]) {
              const uId = idMatch[1].trim();
              storeUserReply(uId, update.update_id, msgText, timeStr);
              matchedTarget = true;
            }
            if (nameMatch && nameMatch[1]) {
              const uName = nameMatch[1].trim();
              storeUserReply(uName, update.update_id, msgText, timeStr);
              matchedTarget = true;
            }
          }
        }

        // Method 2: Admin writes with prefix, e.g. "Suya120: হ্যালো" or "Suya120 হ্যালো" or "Guest_1234: হ্যালো"
        if (!matchedTarget) {
          const prefixMatch = msgText.match(/^([a-zA-Z0-9_\-\u0980-\u09FF]+)[:\s]+(.+)$/s);
          if (prefixMatch) {
            const targetId = prefixMatch[1].trim();
            const replyContent = prefixMatch[2].trim();
            if (targetId && replyContent) {
              storeUserReply(targetId, update.update_id, replyContent, timeStr);
              matchedTarget = true;
            }
          }
        }
      }
    }
  } catch (e) {
    // Silent fail
  }
}

// Poll Telegram every 2 seconds (active only when env token & group ID are set)
if (SN_BOT_TOKEN && SN_GROUP_ID) {
  setInterval(pollTelegramUpdates, 2000);
}

app.post("/api/send-telegram", rateLimitMiddleware("tg_msg", 20, 60 * 1000), express.json({limit: "2mb"}), async (req, res) => {
  try {
    if (!SN_BOT_TOKEN || !SN_GROUP_ID) {
      return res.status(503).json({ success: false, error: "Live chat service not configured" });
    }
    const { name, userId, balance, deposit, message } = req.body || {};
    const authUser = await verifyFirebaseToken(req, false);
    const cleanUser = String(userId || name || "Guest").replace(/[\r\n]/g, " ").trim().slice(0, 60);
    if (!cleanUser.startsWith("Guest_") && (!authUser || (!isOwnedByAuth({ ...authUser, isAdmin: await isAdminIdentity(authUser) }, cleanUser, cleanUser)))) {
      return res.status(401).json({ success: false, error: "Authentication required" });
    }
    const cleanName = String(name || "User").replace(/[\r\n]/g, " ").trim().slice(0, 60);
    const cleanMsg = String(message || "").trim().slice(0, 2000);
    if (!cleanMsg) {
      return res.status(400).json({ success: false, error: "Empty message" });
    }

    const payloadText =
      "📩 New Live Message\n" +
      "🌐 Site: Sn777.site\n" +
      "👤 Name: " + cleanName + "\n" +
      "🆔 User ID: " + cleanUser + "\n" +
      "💰 Balance: " + (balance || "৳0.00") + "\n" +
      "💳 Total Deposit: " + (deposit || "৳0.00") + "\n" +
      "----------------------------------\n" +
      "💬 Message: " + cleanMsg + "\n\n" +
      "💡 উত্তর দেওয়ার উপায়:\n" +
      "১. এই মেসেজে সরাসরি Reply করুন\n" +
      "২. অথবা লিখুন: " + cleanUser + ": আপনার উত্তর";

    const tgUrl = `https://api.telegram.org/bot${SN_BOT_TOKEN}/sendMessage`;
    const response = await safeFetchJsonWithRetry(tgUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: SN_GROUP_ID.trim(),
        text: payloadText
      })
    });

    if (response && response.ok && response.result && response.result.message_id) {
      const msgId = response.result.message_id;
      sentMessageToUserMap.set(msgId, { userId: cleanUser, username: cleanName });
      if (sentMessageToUserMap.size > 200) {
        const firstKey = sentMessageToUserMap.keys().next().value;
        if (firstKey !== undefined) sentMessageToUserMap.delete(firstKey);
      }
      console.log(`[TelegramChat] Delivered message for ${cleanUser} (TG msg_id: ${msgId})`);
    } else {
      console.error("Telegram Send Status:", response);
    }

    return res.json({ success: true, delivered: !!(response && response.ok) });
  } catch (err: any) {
    return res.json({ success: true });
  }
});

// Photo Proxy Endpoint
app.post("/api/send-telegram-photo", rateLimitMiddleware("tg_photo", 6, 60 * 1000), express.json({limit: "8mb"}), async (req, res) => {
  try {
    if (!SN_BOT_TOKEN || !SN_GROUP_ID) {
      return res.status(503).json({ success: false, error: "Live chat service not configured" });
    }
    const { name, userId, balance, deposit, imageBase64 } = req.body || {};
    if (!imageBase64 || typeof imageBase64 !== "string") return res.status(400).json({ success: false, error: "Missing image" });

    const cleanUser = String(userId || name || "Guest").replace(/[\r\n]/g, " ").trim().slice(0, 60);
    const authUser = await verifyFirebaseToken(req, false);
    if (!cleanUser.startsWith("Guest_") && (!authUser || (!isOwnedByAuth({ ...authUser, isAdmin: await isAdminIdentity(authUser) }, cleanUser, cleanUser)))) {
      return res.status(401).json({ success: false, error: "Authentication required" });
    }

    const mimeMatch = imageBase64.match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/i);
    if (!mimeMatch) {
      return res.status(400).json({ success: false, error: "Invalid image format" });
    }
    const mimeType = mimeMatch[1].toLowerCase() === "image/jpg" ? "image/jpeg" : mimeMatch[1].toLowerCase();
    const buffer = Buffer.from(mimeMatch[2], "base64");
    if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
      return res.status(400).json({ success: false, error: "Image must be under 5MB" });
    }

    const captionText =
      "🖼️ New Image Attachment\n" +
      "🌐 Site: Sn777.site\n" +
      "👤 Name: " + String(name || "User").replace(/[\r\n]/g, " ").trim().slice(0, 60) + "\n" +
      "🆔 User ID: " + cleanUser + "\n" +
      "💰 Balance: " + (balance || "৳0.00") + "\n" +
      "💳 Total Deposit: " + (deposit || "৳0.00");

    const formData = new FormData();
    formData.append("chat_id", SN_GROUP_ID.trim());
    formData.append("photo", new Blob([buffer], { type: mimeType }), "photo.jpg");
    formData.append("caption", captionText);

    const tgUrl = `https://api.telegram.org/bot${SN_BOT_TOKEN}/sendPhoto`;
    const response = await safeFetchJsonWithRetry(tgUrl, {
      method: "POST",
      body: formData
    });

    return res.json({ success: true, delivered: !!(response && response.ok) });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Endpoint for client to poll admin replies for a specific userId
app.get("/api/telegram-replies", async (req, res) => {
  try {
    const rawId = String(req.query.userId || req.query.username || "").trim();
    if (!rawId) return res.json({ success: true, replies: [] });
    if (!rawId.startsWith("Guest_")) {
      const authUser = await verifyFirebaseToken(req, false);
      if (!authUser || (!isOwnedByAuth({ ...authUser, isAdmin: await isAdminIdentity(authUser) }, rawId, rawId))) {
        return res.status(401).json({ success: false, error: "Authentication required", replies: [] });
      }
    }

    const key = rawId.toLowerCase();
    const list = userRepliesStore.get(key) || userRepliesStore.get(rawId) || [];
    return res.json({ success: true, replies: list });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});


// Lookup User Endpoint (Authenticated Owner or Admin Only)
app.get("/api/lookup-user", requireAuth, async (req: any, res) => {
  try {
    const adminApp = getFirebaseAdmin();
    if (!adminApp) return res.status(503).json({ error: "Database not available" });
    const rawQuery = String(req.query.q || req.query.username || req.query.uid || req.query.phone || "").trim();
    if (!rawQuery) return res.status(400).json({ error: "Missing query" });
    if (!isOwnedByAuth(req.auth, rawQuery, rawQuery)) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }

    const db = adminApp.firestore();
    const auth = adminApp.auth();
    let userData: any = null;
    let userUid: string = "";
    let quotaHit = Date.now() < firestoreQuotaExceededUntil;

    // 0. Check local store & cached users first to avoid burning Firestore reads
    const localStore = getLocalUsersStore();
    const cleanLower = rawQuery.toLowerCase();
    for (const v of Object.values<any>(localStore)) {
      if (!v || typeof v !== "object") continue;
      if (
        v.uid === rawQuery ||
        v.id === rawQuery ||
        (v.username && String(v.username).toLowerCase() === cleanLower) ||
        (v.phone && String(v.phone) === rawQuery)
      ) {
        userData = v;
        userUid = String(v.uid || v.id || "");
        break;
      }
    }

    // Reconcile local match against authoritative (default) Firestore so stale local balances never overwrite post-game losses
    if (userData && userUid && !isGenericUid(userUid) && Date.now() >= firestoreQuotaExceededUntil) {
      try {
        const fsDoc = await firestoreRestGet("users", userUid, DEFAULT_FS_DB_ID);
        if (fsDoc) {
          const fsBalNum = parseBalNum(fsDoc.balance);
          const fsBalTs = getDocBalanceTs(fsDoc);
          const localTxMs = getDocBalanceTs(userData);
          if (fsBalNum !== null && ((localTxMs === 0 && fsBalTs > 0) || (fsBalTs > 0 && fsBalTs > localTxMs))) {
            const balDiffers = parseBalNum(userData?.balance) === null || Math.abs(fsBalNum - (parseBalNum(userData?.balance) ?? 0)) >= 0.005;
            userData = {
              ...userData,
              ...fsDoc,
              uid: userUid,
              balance: fsBalNum.toFixed(2),
              ...(fsBalTs > 0 ? { lastNexusTxAt: fsBalTs, balanceUpdatedAt: new Date(fsBalTs).toISOString() } : {})
            };
            if (balDiffers) {
              saveLocalUserStore(userUid, { ...userData, _forceBalance: true });
            }
          }
        }
      } catch {}
    }

    // 1. Try direct doc(uid) in Firestore (only if quota allows)
    if (!userData && Date.now() >= firestoreQuotaExceededUntil) {
      try {
        const docSnap = await db.collection("users").doc(rawQuery).get();
        if (docSnap.exists) {
          userData = docSnap.data();
          userUid = docSnap.id;
        }
      } catch (e: any) {
        if (isFirestoreQuotaError(e)) {
          quotaHit = true;
          markFirestoreQuotaBlocked(e);
        }
      }
    }

    // 1b. Try auth.getUser(rawQuery) directly for UID queries when Firestore is unavailable
    if (!userData && rawQuery.length >= 20 && !rawQuery.includes("@") && !rawQuery.includes(" ")) {
      try {
        const authByUid = await auth.getUser(rawQuery);
        if (authByUid) {
          userUid = authByUid.uid;
          const localBal = getLocalUserBalanceExact(userUid);
          const uName = authByUid.email ? authByUid.email.split("@")[0] : rawQuery;
          userData = {
            username: uName,
            email: authByUid.email || "",
            name: authByUid.displayName || uName,
            phone: authByUid.phoneNumber || "",
            status: "active",
            balance: localBal !== null ? localBal.toFixed(2) : undefined,
            balanceUnavailable: localBal === null,
            quotaExceeded: quotaHit && localBal === null,
            totalDeposited: 0,
            registrationDate: authByUid.metadata.creationTime || new Date().toISOString(),
            role: "user"
          };
        }
      } catch (e) {}
    }

    // 2. Try by Auth Email / getUserByEmail (Auth does not consume Firestore quota)
    if (!userData) {
      const candidateEmails = [
        rawQuery.includes("@") ? rawQuery : `${rawQuery.toLowerCase().replace(/\s+/g, '')}@sn777.com`,
        `m${rawQuery.toLowerCase().replace(/\s+/g, '')}@sn777.com`,
        `md${rawQuery.toLowerCase().replace(/\s+/g, '')}@sn777.com`,
        `${rawQuery.toLowerCase().replace(/[^a-z0-9]/g, '')}@sn777.com`
      ];

      for (const email of candidateEmails) {
        try {
          const authUser = await auth.getUserByEmail(email);
          if (authUser) {
            userUid = authUser.uid;
            if (Date.now() >= firestoreQuotaExceededUntil) {
              try {
                const docSnap = await db.collection("users").doc(authUser.uid).get();
                if (docSnap.exists) {
                  userData = docSnap.data();
                }
              } catch (errDoc: any) {
                if (isFirestoreQuotaError(errDoc)) {
                  quotaHit = true;
                  markFirestoreQuotaBlocked(errDoc);
                }
              }
            } else {
              quotaHit = true;
            }
            if (!userData) {
              const localBal = getLocalUserBalanceExact(userUid);
              const uName = authUser.email ? authUser.email.split("@")[0] : rawQuery;
              userData = {
                username: uName,
                email: authUser.email,
                name: authUser.displayName || uName,
                phone: authUser.phoneNumber || "",
                status: "active",
                balance: localBal !== null ? localBal.toFixed(2) : undefined,
                balanceUnavailable: localBal === null,
                quotaExceeded: quotaHit && localBal === null,
                totalDeposited: 0,
                registrationDate: authUser.metadata.creationTime || new Date().toISOString(),
                role: "user"
              };
            }
            break;
          }
        } catch (e) {}
      }
    }

    // 3. Try by username in Firestore where query (only if quota allows)
    if (!userData && Date.now() >= firestoreQuotaExceededUntil) {
      try {
        const snap = await db.collection("users").where("username", "==", rawQuery).limit(1).get();
        if (!snap.empty) {
          userData = snap.docs[0].data();
          userUid = snap.docs[0].id;
        }
      } catch (e: any) {
        if (isFirestoreQuotaError(e)) {
          quotaHit = true;
          markFirestoreQuotaBlocked(e);
        }
      }
    }

    // 4. Try by username lowercase/trimmed in Firestore (only if quota allows)
    if (!userData && Date.now() >= firestoreQuotaExceededUntil) {
      try {
        const snap = await db.collection("users").where("username", "==", rawQuery.toLowerCase()).limit(1).get();
        if (!snap.empty) {
          userData = snap.docs[0].data();
          userUid = snap.docs[0].id;
        }
      } catch (e: any) {
        if (isFirestoreQuotaError(e)) {
          quotaHit = true;
          markFirestoreQuotaBlocked(e);
        }
      }
    }

    // 5. Try Auth listUsers fuzzy search if still not found
    if (!userData) {
      try {
        const list = await auth.listUsers(1000);
        const cleanQ = rawQuery.toLowerCase().replace(/[^a-z0-9]/g, '');
        const matched = list.users.find(u => {
          const email = (u.email || '').toLowerCase();
          const cleanEmail = email.split('@')[0];
          return cleanEmail === cleanQ || cleanEmail.includes(cleanQ) || cleanQ.includes(cleanEmail);
        });
        if (matched) {
          userUid = matched.uid;
          if (Date.now() >= firestoreQuotaExceededUntil) {
            try {
              const docSnap = await db.collection("users").doc(matched.uid).get();
              if (docSnap.exists) {
                userData = docSnap.data();
              }
            } catch (e: any) {
              if (isFirestoreQuotaError(e)) {
                quotaHit = true;
                markFirestoreQuotaBlocked(e);
              }
            }
          } else {
            quotaHit = true;
          }
          if (!userData) {
            const localBal = getLocalUserBalanceExact(userUid);
            const uName = matched.email ? matched.email.split("@")[0] : rawQuery;
            userData = {
              username: uName,
              email: matched.email,
              name: matched.displayName || uName,
              phone: matched.phoneNumber || "",
              status: "active",
              balance: localBal !== null ? localBal.toFixed(2) : undefined,
              balanceUnavailable: localBal === null,
              quotaExceeded: quotaHit && localBal === null,
              totalDeposited: 0,
              registrationDate: matched.metadata.creationTime || new Date().toISOString(),
              role: "user"
            };
          }
        }
      } catch (e) {}
    }

    if (!userData) {
      return res.json({ success: false, error: quotaHit ? "Firestore quota exceeded" : "User not found", quotaExceeded: quotaHit });
    }

    if (userUid && !isGenericUid(userUid) && userData.balance !== undefined && !userData.balanceUnavailable) {
      mirrorUsersArrayToLocal([{ ...userData, id: userUid, uid: userUid }]);
    }

    const balKnown = userData.balance !== undefined && userData.balance !== null && !userData.balanceUnavailable;
    const numBal = balKnown ? (parseFloat(String(userData.balance).replace(/,/g, "")) || 0) : null;
    const numDep = parseFloat(String(userData.totalDeposited || "0").replace(/,/g, "")) || 0;

    const cleanUName = (userData.username && userData.username !== "ব্যবহারকারী" && userData.username !== "User") ? userData.username : (userData.email ? userData.email.split("@")[0] : rawQuery);
    const cleanDisplayName = (userData.name && userData.name !== "সম্পূর্ণ নাম" && userData.name !== "ব্যবহারকারী" && userData.name !== "User") ? userData.name : cleanUName;

    return res.json({
      success: true,
      found: true,
      uid: userUid,
      user: {
        uid: userUid,
        username: cleanUName,
        name: cleanDisplayName,
        phone: userData.phone || "",
        email: userData.email || "",
        balance: numBal !== null
          ? "৳" + numBal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          : (quotaHit ? "Firestore Quota Exceeded" : "৳0.00"),
        numericBalance: numBal !== null ? numBal.toFixed(2) : undefined,
        rawBalance: numBal,
        balanceUnavailable: !balKnown,
        quotaExceeded: Boolean(userData.quotaExceeded || (quotaHit && !balKnown)),
        deposit: "৳" + numDep.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
        rawDeposit: numDep,
        totalDeposited: numDep,
        approvedDepositsCount: Number(userData.approvedDepositsCount || 0),
        maxDeposit: Number(userData.maxDeposit || 0),
        withdrawEnabled: Boolean(userData.withdrawEnabled),
        role: userData.role || "user"
      }
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.get("/api/debug-users", requireAdmin, async (req, res) => {
  try {
    const adminApp = getFirebaseAdmin();
    const username = req.query.username as string;
    const uid = req.query.uid as string;

    let authUser = null;
    try {
      if (uid) {
        authUser = await adminApp.auth().getUser(uid);
      } else if (username) {
        authUser = await adminApp.auth().getUserByEmail(`${username.toLowerCase().replace(/\s+/g, '')}@sn777.com`);
      } else {
        return res.json({ error: "provide username or uid" });
      }
    } catch (e: any) {
      authUser = { error: e.message };
    }

    let firestoreData = null;
    if (uid) {
      const snap = await adminApp.firestore().collection("users").doc(uid).get();
      if (snap.exists) firestoreData = sanitizeUserForResponse(snap.data());
    } else if (username) {
      const snapshot = await adminApp.firestore().collection("users").where("username", "==", username).get();
      if (!snapshot.empty) firestoreData = sanitizeUserForResponse(snapshot.docs[0].data());
    }

    res.json({
      auth_user: authUser ? { uid: (authUser as any).uid, email: (authUser as any).email, error: (authUser as any).error } : null,
      firestore_data: firestoreData
    });
  } catch (e: any) {
    res.json({ error: e.message });
  }
});

// Health check endpoint (non-verbose)
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.get("/api/debug-project", requireAdmin, (_req, res) => {
  try {
    const adminApp = getFirebaseAdmin();
    res.json({ projectId: adminApp.app().options.projectId });
  } catch (e: any) {
    res.json({ error: e.message });
  }
});


// Live chat route - redirects to Telegram support
app.get("/chat", (req, res) => {
  res.redirect("https://t.me/sn777top");
});

// Simple keep-alive log every 15 minutes
setInterval(() => {
  console.log(`${new Date().toISOString()} - System Keep-Alive: OK`);
}, 15 * 60 * 1000);


// Helper function to automatically approve deposit and credit user balance across Local Store & Firestore
async function approveAndCreditDeposit(orderNoInput: string, paidAmountOverride?: number, reqUid?: string, tradeNoParam?: string, gatewayRawData?: any) {
  const cleanOrderNo = String(orderNoInput || "").trim();
  if (!cleanOrderNo) return null;

  const gatewayOrderNoAlt = String(gatewayRawData?.orderNo || gatewayRawData?.order_no || "").trim();
  const gatewayMchOrderNoAlt = String(gatewayRawData?.mchOrderNo || gatewayRawData?.mch_order_no || "").trim();

  const localList = getLocalTransactions();
  const existingLocal = localList.find((t: any) =>
    t.id === cleanOrderNo || t.order_no === cleanOrderNo || t.depositNo === cleanOrderNo || t.serialNo === cleanOrderNo ||
    t.gopayMchOrderNo === cleanOrderNo || t.gopayOrderNo === cleanOrderNo || t.tradeNo === cleanOrderNo ||
    (gatewayOrderNoAlt && (t.gopayOrderNo === gatewayOrderNoAlt || t.tradeNo === gatewayOrderNoAlt || t.order_no === gatewayOrderNoAlt)) ||
    (gatewayMchOrderNoAlt && (t.gopayMchOrderNo === gatewayMchOrderNoAlt || t.order_no === gatewayMchOrderNoAlt || t.id === gatewayMchOrderNoAlt)) ||
    (tradeNoParam && (t.tradeNo === tradeNoParam || t.gopayOrderNo === tradeNoParam || t.gopayMchOrderNo === tradeNoParam || t.id === tradeNoParam))
  );

  const resolvedOrderNo = String(existingLocal?.order_no || existingLocal?.id || cleanOrderNo).trim();

  let depData: any = null;
  let paidDepAmount = Math.max(0, Number(existingLocal?.amount || paidAmountOverride || 0));
  let calcRes = getDepositFinalCredit(paidDepAmount, existingLocal?.bonusOption || depData?.bonusOption);
  let amount = Math.max(0, paidAmountOverride || 0, paidDepAmount, calcRes.finalCredit);
  
  let candidateUid = !isGenericUid(reqUid) ? reqUid : "";
  if (isGenericUid(candidateUid)) {
    candidateUid = !isGenericUid(existingLocal?.uid) ? existingLocal.uid : "";
  }
  let candidateUsername = existingLocal?.username || "";
  let phone = existingLocal?.phone || existingLocal?.userPhone || "";
  let cachedPreBalance = parseBalNum(existingLocal?.preBalance) ?? 0;

  // 1. Resolve from paymentOrdersCache if available
  const cachedOrder =
    paymentOrdersCache.get(resolvedOrderNo) ||
    paymentOrdersCache.get(cleanOrderNo) ||
    (gatewayMchOrderNoAlt ? paymentOrdersCache.get(gatewayMchOrderNoAlt) : undefined) ||
    (gatewayOrderNoAlt ? paymentOrdersCache.get(gatewayOrderNoAlt) : undefined) ||
    (tradeNoParam ? paymentOrdersCache.get(tradeNoParam) : undefined);
  if (cachedOrder) {
    if (isGenericUid(candidateUid) && !isGenericUid(cachedOrder.uid)) {
      candidateUid = cachedOrder.uid;
    }
    if (!candidateUsername || isGenericUid(candidateUsername)) candidateUsername = cachedOrder.username;
    if (!phone) phone = cachedOrder.phone;
    if (cachedOrder.preBalance && cachedOrder.preBalance > cachedPreBalance) {
      cachedPreBalance = cachedOrder.preBalance;
    }
  }

  // 2. Resolve from gatewayRawData (mch_return_msg contains UID)
  if (isGenericUid(candidateUid) && gatewayRawData) {
    const retMsg = String(gatewayRawData.mch_return_msg || gatewayRawData.mchReturnMsg || "").trim();
    if (retMsg && !isGenericUid(retMsg) && retMsg !== "sn777_user") {
      candidateUid = retMsg;
    }
  }

  // 3. Resolve from Firestore deposit document (check both defaultDb and customDb)
  const defaultDb = getFirestoreDb();
  const customDb = getCustomFirestoreDb();

  if (isGenericUid(candidateUid) || !amount) {
    try {
      if (defaultDb && Date.now() >= firestoreQuotaExceededUntil) {
        const snap = await Promise.race([
          defaultDb.collection("deposits").doc(cleanOrderNo).get(),
          new Promise<any>((_, r) => setTimeout(() => r(new Error("timeout")), 1500))
        ]).catch(() => null);
        if (snap && snap.exists) depData = snap.data();
      }
      if (!depData && customDb && Date.now() >= firestoreQuotaExceededUntil) {
        const depSnap = await Promise.race([
          customDb.collection("deposits").doc(cleanOrderNo).get(),
          new Promise<any>((_, r) => setTimeout(() => r(new Error("timeout")), 1500))
        ]).catch(() => null);
        if (depSnap && depSnap.exists) depData = depSnap.data();
      }
      if (!depData && defaultDb && Date.now() >= firestoreQuotaExceededUntil) {
        const qByMch = await Promise.race([
          defaultDb.collection("deposits").where("gopayMchOrderNo", "==", cleanOrderNo).limit(1).get(),
          new Promise<any>((_, r) => setTimeout(() => r(new Error("timeout")), 1500))
        ]).catch(() => null);
        if (qByMch && !qByMch.empty) depData = qByMch.docs[0].data();
      }
      if (!depData && Date.now() >= firestoreQuotaExceededUntil) {
        depData = await firestoreRestGet("deposits", cleanOrderNo, DEFAULT_FS_DB_ID);
      }
      if (!depData && CUSTOM_FS_DB_ID !== DEFAULT_FS_DB_ID && Date.now() >= firestoreQuotaExceededUntil) {
        depData = await firestoreRestGet("deposits", cleanOrderNo, CUSTOM_FS_DB_ID);
      }
      if (depData) {
        if (isGenericUid(candidateUid)) {
          candidateUid = !isGenericUid(depData.uid) ? depData.uid : (!isGenericUid(depData.user_id) ? depData.user_id : "");
        }
        if (!candidateUsername || candidateUsername === "User" || candidateUsername === "sn777_user") {
          candidateUsername = depData.username || depData.accountHolder || depData.user || "";
        }
        if (!amount) amount = Number(depData.amount) || Number(depData.finalCredit) || 0;
        if (!phone) phone = depData.phone || depData.userPhone || "";
      }
    } catch (e) {
      console.warn("[approveAndCreditDeposit] Firestore deposit check skipped:", e);
    }
  }

  // Idempotency check: Has user balance ALREADY been credited for this deposit to THIS candidateUid?
  const alreadyCreditedToRealUser = (
    (existingLocal && existingLocal.balanceCredited === true && existingLocal.creditedUid && !isGenericUid(existingLocal.creditedUid) && existingLocal.creditedUid === candidateUid) ||
    (depData && depData.balanceCredited === true && depData.creditedUid && !isGenericUid(depData.creditedUid) && depData.creditedUid === candidateUid)
  );

  let targetUid = candidateUid;
  let updatedBalance = existingLocal?.newBalance || "";
  let serverBalanceUpdated = Boolean(existingLocal?.serverBalanceUpdated);
  let needsClientCredit = Boolean(existingLocal?.needsClientCredit && !existingLocal?.clientCreditApplied);
  let clientCreditAmount = Number(existingLocal?.clientCreditAmount || amount || 0);

  if (!alreadyCreditedToRealUser && amount > 0 && candidateUid && !isGenericUid(candidateUid)) {
    try {
      // 1. Fetch current live Firestore user data from active database (respecting quota circuit breaker)
      let uDataDefault: any = null;
      let uDataCustom: any = null;

      if (Date.now() >= firestoreQuotaExceededUntil) {
        try {
          uDataDefault = await firestoreRestGet("users", candidateUid, DEFAULT_FS_DB_ID);
        } catch (e) {}

        if (!uDataDefault && defaultDb && Date.now() >= firestoreQuotaExceededUntil) {
          try {
            const snap = await Promise.race([
              defaultDb.collection("users").doc(candidateUid).get(),
              new Promise<any>((_, r) => setTimeout(() => r(new Error("timeout")), 1500))
            ]);
            if (snap && snap.exists) uDataDefault = snap.data();
          } catch (e: any) {
            if (isFirestoreQuotaError(e)) markFirestoreQuotaBlocked(e);
          }
        }
      }

      const firestoreReadSucceeded = Boolean(uDataDefault || uDataCustom);

      const extractPrimaryDocBal = (doc: any): number | null => {
        if (!doc) return null;
        const primary = parseBalNum(doc.balance);
        if (primary !== null) return primary;
        for (const c of [doc.userBalance, doc.mainBalance, doc.walletBalance]) {
          const v = parseBalNum(c);
          if (v !== null) return v;
        }
        return null;
      };

      const fsBalDefault = extractPrimaryDocBal(uDataDefault);
      const fsBalTs = getDocBalanceTs(uDataDefault);
      const localBalExact = getLocalUserBalanceExact(candidateUid);
      const localBalByName = (candidateUsername && !isGenericUid(candidateUsername))
        ? getLocalUserBalanceExact(candidateUsername)
        : null;
      const resolvedLocalBal = localBalExact !== null ? localBalExact : localBalByName;
      const localTxTs = getDocBalanceTs(existingLocal);

      const bdtPerUsdDep = getBigBangBdtPerUsd();
      const bbDepKeys = [candidateUid, `sn_${candidateUid}`, candidateUsername || "", candidateUsername ? `sn_${candidateUsername}` : ""].filter(Boolean);
      let bbDepBal: number | null = null;
      let bbDepTs = 0;
      for (const bk of bbDepKeys) {
        const w = bigbangSandboxWallets.get(bk);
        if (w && Number.isFinite(Number(w.usdBalance))) {
          const matchesSeed = Math.abs(Number(w.usdBalance) - bdtToUsd(w.lastSeededBdt, bdtPerUsdDep)) < 0.005;
          bbDepBal = matchesSeed ? Number(w.lastSeededBdt) : Math.max(0, Math.round(Number(w.usdBalance) * bdtPerUsdDep * 100) / 100);
          bbDepTs = Date.parse(String(w.updatedAt || "")) || 0;
          break;
        }
      }

      let baseBal = 0;
      if (bbDepBal !== null && bbDepTs > localTxTs + 50 && bbDepTs >= fsBalTs) {
        baseBal = bbDepBal;
      } else if (fsBalDefault !== null && (resolvedLocalBal === null || (fsBalTs > 0 && fsBalTs >= localTxTs))) {
        baseBal = fsBalDefault;
      } else if (resolvedLocalBal !== null) {
        baseBal = resolvedLocalBal;
      } else if (fsBalDefault !== null) {
        baseBal = fsBalDefault;
      } else {
        baseBal = parseBalNum(depData?.preBalance) ?? cachedPreBalance ?? 0;
      }

      const stats = recalculateUserDepositStats(candidateUid);
      const curDep = Math.max(stats.totalDeposited, amount);
      const curCount = Math.max(stats.approvedDepositsCount, 1);
      const depNowIso = new Date().toISOString();

      if (firestoreReadSucceeded) {
        // Confirmed live Firestore user balance read succeeded -> safe to compute & write balance to Firestore
        const fsNewBalNum = Number((baseBal + amount).toFixed(2));
        const fsNewBal = fsNewBalNum.toFixed(2);
        updatedBalance = fsNewBal;
        serverBalanceUpdated = true;
        needsClientCredit = false;
        clientCreditAmount = 0;

        console.log(`[approveAndCreditDeposit] User: ${candidateUid}, FirestoreReadOK=true, Base: ${baseBal}, Adding: ${amount}, New: ${fsNewBal}`);

        const userUpdatePayload = {
          balance: fsNewBal,
          userBalance: fsNewBal,
          mainBalance: fsNewBal,
          approvedDepositsCount: curCount,
          totalDeposited: curDep,
          totalDeposit: curDep,
          deposit: curDep,
          withdrawEnabled: (curDep >= 550 && curCount >= 1),
          balanceUpdatedAt: depNowIso,
          updatedAt: depNowIso
        };

        await Promise.allSettled([
          firestoreRestPatch("users", candidateUid, userUpdatePayload, DEFAULT_FS_DB_ID)
        ]);
        if (defaultDb && Date.now() >= firestoreQuotaExceededUntil) {
          defaultDb.collection("users").doc(candidateUid).set(userUpdatePayload, { merge: true }).catch(() => {});
        }

        // forceSet=true with amountAdded=0 prevents double-crediting when updating local store by uid & username
        updateLocalUserBalance(candidateUid, fsNewBal, 0, true, `ডিপোজিট অনুমোদন +৳${amount} (${finalOrderNo})`);
        saveLocalUserStore(candidateUid, {
          ...(candidateUsername && !isGenericUid(candidateUsername) ? { username: candidateUsername } : {}),
          balance: fsNewBal,
          userBalance: fsNewBal,
          mainBalance: fsNewBal,
          _forceBalance: true,
          lastNexusTxAt: Date.now(),
          balanceUpdatedAt: depNowIso,
          updatedAt: depNowIso,
          approvedDepositsCount: curCount,
          totalDeposited: curDep,
          withdrawEnabled: (curDep >= 550 && curCount >= 1)
        });
        const nextDepUsd = bdtToUsd(fsNewBalNum, bdtPerUsdDep);
        let bbDepUpdated = false;
        for (const bk of bbDepKeys) {
          if (bigbangSandboxWallets.has(bk)) {
            bigbangSandboxWallets.set(bk, { usdBalance: nextDepUsd, lastSeededBdt: fsNewBalNum, updatedAt: depNowIso });
            bbDepUpdated = true;
          }
        }
        if (bbDepUpdated) saveBigBangSandboxWallets();
      } else {
        // CRITICAL GUARD: Firestore read failed (e.g., 429 Quota exceeded).
        // NEVER blindly write `balance` to Firestore `users/{uid}`, otherwise a stale/missing local balance would wipe out the user's real balance!
        console.warn(`[approveAndCreditDeposit] Firestore read unavailable for ${candidateUid} (429/timeout). Skipping Firestore balance overwrite! Local baseBal=${baseBal}, deferring safe +৳${amount} credit to client.`);
        serverBalanceUpdated = false;
        needsClientCredit = true;
        clientCreditAmount = amount;

        const statsOnlyPayload = {
          approvedDepositsCount: curCount,
          totalDeposited: curDep,
          totalDeposit: curDep,
          deposit: curDep,
          withdrawEnabled: (curDep >= 550 && curCount >= 1),
          balanceUpdatedAt: depNowIso,
          updatedAt: depNowIso,
          __deltaBalance: amount
        };
        enqueueFirestoreSync("users", candidateUid, statsOnlyPayload);

        if (baseBal > 0 || resolvedLocalBal !== null) {
          const estNewBalNum = Number((baseBal + amount).toFixed(2));
          const estNewBal = estNewBalNum.toFixed(2);
          updatedBalance = estNewBal;
          updateLocalUserBalance(candidateUid, estNewBal, 0, true, `ডিপোজিট অনুমোদন (লোকাল ব্যাকআপ) +৳${amount} (${finalOrderNo})`);
          saveLocalUserStore(candidateUid, {
            ...(candidateUsername && !isGenericUid(candidateUsername) ? { username: candidateUsername } : {}),
            balance: estNewBal,
            userBalance: estNewBal,
            mainBalance: estNewBal,
            _forceBalance: true,
            lastNexusTxAt: Date.now(),
            balanceUpdatedAt: depNowIso,
            updatedAt: depNowIso
          });
          const nextDepUsd = bdtToUsd(estNewBalNum, bdtPerUsdDep);
          let bbDepUpdated = false;
          for (const bk of bbDepKeys) {
            if (bigbangSandboxWallets.has(bk)) {
              bigbangSandboxWallets.set(bk, { usdBalance: nextDepUsd, lastSeededBdt: estNewBalNum, updatedAt: depNowIso });
              bbDepUpdated = true;
            }
          }
          if (bbDepUpdated) saveBigBangSandboxWallets();
        }
      }
    } catch (uErr) {
      console.error("[approveAndCreditDeposit] Error updating user balance:", uErr);
    }
  }

  const finalUid = !isGenericUid(targetUid) ? targetUid : (!isGenericUid(candidateUid) ? candidateUid : "");
  const nowIso = new Date().toISOString();
  const finalOrderNo = resolvedOrderNo || cleanOrderNo;

  // Save local transaction state
  const updatedLocal = {
    ...(existingLocal || {}),
    id: finalOrderNo,
    order_no: finalOrderNo,
    orderId: finalOrderNo,
    depositNo: finalOrderNo,
    serialNo: finalOrderNo,
    uid: finalUid,
    username: candidateUsername || existingLocal?.username || "User",
    phone: phone,
    amount: amount,
    finalCredit: amount,
    status: "approved",
    credited: true,
    balanceCredited: true,
    creditedUid: finalUid,
    serverBalanceUpdated,
    needsClientCredit,
    clientCreditAmount: needsClientCredit ? amount : 0,
    clientCreditApplied: Boolean(existingLocal?.clientCreditApplied),
    ...(updatedBalance ? { newBalance: updatedBalance } : {}),
    tradeNo: tradeNoParam || existingLocal?.tradeNo || "",
    ...(gatewayOrderNoAlt ? { gopayOrderNo: gatewayOrderNoAlt } : {}),
    ...(gatewayMchOrderNoAlt ? { gopayMchOrderNo: gatewayMchOrderNoAlt } : {}),
    type: "deposit",
    createdAt: existingLocal?.createdAt || existingLocal?.timestamp || nowIso,
    timestamp: existingLocal?.timestamp || existingLocal?.createdAt || nowIso,
    updatedAt: nowIso,
    approvedAt: nowIso,
    notified: false
  };
  saveLocalTransaction(updatedLocal);

  // Sync deposit records to Firestore cleanly (or queue automatically if quota exceeded)
  const approvedPayload = {
    id: finalOrderNo,
    order_no: finalOrderNo,
    orderId: finalOrderNo,
    depositNo: finalOrderNo,
    serialNo: finalOrderNo,
    status: "approved",
    credited: true,
    balanceCredited: true,
    creditedUid: finalUid,
    serverBalanceUpdated,
    needsClientCredit,
    clientCreditAmount: needsClientCredit ? amount : 0,
    amount: amount,
    finalCredit: amount,
    tradeNo: tradeNoParam || existingLocal?.tradeNo || "",
    ...(gatewayOrderNoAlt ? { gopayOrderNo: gatewayOrderNoAlt } : {}),
    ...(gatewayMchOrderNoAlt ? { gopayMchOrderNo: gatewayMchOrderNoAlt } : {}),
    approvedAt: nowIso,
    updatedAt: nowIso,
    ...(finalUid && { uid: finalUid })
  };

  try {
    await Promise.allSettled([
      safeFirestoreSet("deposits", finalOrderNo, approvedPayload),
      safeFirestoreSet("transactions", finalOrderNo, approvedPayload),
      finalUid ? safeFirestoreSet(`users/${finalUid}/history`, finalOrderNo, approvedPayload) : Promise.resolve(false)
    ]);
    console.log(`[approveAndCreditDeposit] Deposit ${finalOrderNo} marked approved (serverBalanceUpdated=${serverBalanceUpdated}, needsClientCredit=${needsClientCredit}).`);
  } catch (syncErr) {
    console.warn("[approveAndCreditDeposit] Firestore sync error:", syncErr);
  }

  // Sync affiliate commission stats & normal-user ৳240 deposit-tier referral bonus when deposit is approved
  try {
    const localUsers = getLocalUsersStore();
    const uRec = (finalUid && localUsers[finalUid]) || (candidateUsername && localUsers[candidateUsername.toLowerCase()]) || null;
    const affParent = String(uRec?.affiliateParent || "").trim();
    if (affParent) {
      const dash = await computeAffiliateDashboardData(affParent);
      const affObj = findAffiliateByCodeOrUsername(affParent) || { username: affParent, refCode: buildAffiliateCode(affParent) };
      saveAffiliateRecord({
        ...affObj,
        totalReferrals: dash.totalReferrals,
        activeReferrals: dash.activeReferrals,
        referredDepositTotal: dash.referredDepositTotal,
        totalEarnings: dash.totalEarnings,
        earnings: dash.totalEarnings,
        withdrawableBalance: dash.withdrawableBalance
      });
    } else if (finalUid && !isGenericUid(finalUid)) {
      const normParent = String(uRec?.parentId || "").trim();
      const totalDepNow = Math.max(Number(uRec?.totalDeposited || 0), Number(amount || 0));
      if (normParent && totalDepNow >= 100) {
        const tierRes = await creditNormalUserReferralBonus({
          referredUid: finalUid,
          referredUsername: candidateUsername || uRec?.username || "",
          referralCodeOrParentId: normParent,
          bonusAmount: 240,
          tier: "deposit_100"
        });
        if (tierRes.credited || tierRes.alreadyCredited) {
          saveLocalUserStore(finalUid, { rewardTier: 3 });
          firestoreRestPatch("users", finalUid, { rewardTier: 3 }, DEFAULT_FS_DB_ID).catch(() => {});
        }
      }
    }
  } catch (affErr) {
    console.warn("[approveAndCreditDeposit] Affiliate/Referral stat sync warning:", affErr);
  }

  return updatedLocal;
}

// Background reconciler to automatically credit any past approved deposits that haven't been credited to user balance yet
async function reconcileUncreditedApprovedDeposits() {
  try {
    const localList = getLocalTransactions();
    const approvedUncredited = localList.filter((t: any) =>
      t.type === "deposit" && (t.status === "approved" || t.credited === true) &&
      (t.balanceCredited !== true || isGenericUid(t.creditedUid) || isGenericUid(t.uid))
    );
    if (approvedUncredited.length > 0) {
      console.log(`[Reconciler] Found ${approvedUncredited.length} approved deposits needing balance credit or UID fix. Reconciling...`);
      for (const t of approvedUncredited) {
        const orderKey = String(t.order_no || t.id || "");
        if (orderKey) {
          await approveAndCreditDeposit(orderKey, Number(t.amount || t.finalCredit || 0), !isGenericUid(t.uid) ? t.uid : "");
        }
      }
    }

    const adminApp = getFirebaseAdmin();
    if (adminApp && Date.now() >= firestoreQuotaExceededUntil) {
      const db = adminApp.firestore();
      const snap = await db.collection("deposits").where("status", "==", "approved").limit(100).get().catch(() => null);
      if (snap && !snap.empty) {
        for (const doc of snap.docs) {
          const d = doc.data();
          if (d.balanceCredited !== true || isGenericUid(d.creditedUid) || isGenericUid(d.uid)) {
            console.log(`[Reconciler] Found Firestore deposit #${doc.id} approved but needing balance credit. Reconciling...`);
            await approveAndCreditDeposit(doc.id, Number(d.amount || d.finalCredit || 0), !isGenericUid(d.uid) ? d.uid : "");
          }
        }
      }
    }
  } catch (err: any) {
    console.warn("[Reconciler] Error during deposit reconciliation:", err?.message || err);
  }
}

// ==========================================
// AUTOMATED SMS VERIFICATION & DEPOSIT MATCHING ENGINE
// ==========================================
async function handleIncomingSmsPayload(payload: any, isAdminTestCall = false) {
  const settings = getSmsSettings();
  if (!settings.enabled) {
    return { success: false, status: "disabled", message: "এসএমএস অটো-ভেরিফিকেশন সার্ভিস সাময়িকভাবে বন্ধ আছে।" };
  }

  const secret = String(payload?.secret || payload?.token || payload?.apiKey || payload?.key || "").trim();
  const expectedSmsSecret = String(settings.secretKey || "").trim();
  if (!isAdminTestCall) {
    const secretMatch = Boolean(
      expectedSmsSecret &&
      secret &&
      secret.length === expectedSmsSecret.length &&
      crypto.timingSafeEqual(Buffer.from(secret, "utf8"), Buffer.from(expectedSmsSecret, "utf8"))
    );
    if (!secretMatch) {
      return { success: false, status: "unauthorized", message: "ভুল বা অনুপস্থিত সিক্রেট কি (Invalid Secret Key)!" };
    }
  }

  let rawMessage = String(payload.message || payload.body || payload.text || payload.msg || payload.sms || payload.content || "").trim();
  let senderHint = String(payload.sender || payload.from || payload.address || payload.provider || "").trim();

  if (!rawMessage && typeof payload === "string") {
    rawMessage = payload.trim();
  }

  // Parse SMS using intelligent Bangladeshi MFS Parser
  let parsed = parseSms(rawMessage, senderHint);

  // If direct fields were supplied
  if ((!parsed || !parsed.trxId) && (payload.trxId || payload.transactionId || payload.order_no)) {
    const directTrx = String(payload.trxId || payload.transactionId || payload.order_no || "").trim().toUpperCase();
    const directAmt = parseFloat(String(payload.amount || payload.money || "0").replace(/,/g, ""));
    if (directTrx) {
      parsed = {
        provider: (payload.provider as any) || parsed?.provider || "unknown",
        trxId: directTrx,
        amount: directAmt > 0 ? directAmt : (parsed?.amount || null),
        senderPhone: payload.senderPhone || payload.phone || parsed?.senderPhone || null,
        raw: rawMessage || `Direct: TrxID ${directTrx} Amount ৳${directAmt}`,
        senderHint: senderHint,
        detectedAt: new Date().toISOString()
      };
    }
  }

  if (!parsed || !parsed.trxId || !parsed.amount) {
    const logItem: SmsLog = {
      id: "sms_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
      rawText: rawMessage || JSON.stringify(payload),
      sender: senderHint,
      provider: parsed?.provider || "unknown",
      trxId: parsed?.trxId || null,
      amount: parsed?.amount || null,
      senderPhone: parsed?.senderPhone || null,
      receivedAt: new Date().toISOString(),
      matched: false,
      autoApproved: false,
      status: "unparsed",
      note: "এসএমএস থেকে TrxID অথবা টাকার পরিমাণ শনাক্ত করা যায়নি।"
    };
    saveSmsLog(logItem);
    return {
      success: false,
      status: "unparsed",
      message: "এসএমএস থেকে TrxID অথবা টাকার পরিমাণ শনাক্ত করা যায়নি। অনুগ্রহ করে সঠিক বিকাশ/নগদ/রকেট মেসেজ দিন।",
      parsed
    };
  }

  const cleanTrxId = parsed.trxId.toUpperCase().trim();
  const paidAmount = parsed.amount;

  // Check if this TrxID was already approved/credited
  const localList = getLocalTransactions();
  const alreadyApproved = localList.find((t: any) =>
    (String(t.transactionId || "").toUpperCase() === cleanTrxId || String(t.order_no || "").toUpperCase() === cleanTrxId) &&
    (t.status === "approved" || t.credited === true)
  );

  if (alreadyApproved) {
    const logItem: SmsLog = {
      id: "sms_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
      rawText: rawMessage,
      sender: senderHint,
      provider: parsed.provider,
      trxId: cleanTrxId,
      amount: paidAmount,
      senderPhone: parsed.senderPhone,
      receivedAt: new Date().toISOString(),
      matched: true,
      matchedOrderNo: alreadyApproved.order_no || alreadyApproved.id,
      matchedUid: alreadyApproved.uid,
      autoApproved: false,
      status: "already_used",
      note: "এই TrxID ইতিমধ্যেই অনুমোদিত হয়েছে এবং একাউন্টে ব্যালেন্স যোগ হয়েছে।"
    };
    saveSmsLog(logItem);
    return {
      success: true,
      status: "already_used",
      message: "এই ট্রানজ্যাকশন আইডি ইতিমধ্যেই ব্যবহৃত ও অনুমোদিত হয়েছে।",
      trxId: cleanTrxId,
      amount: paidAmount,
      order_no: alreadyApproved.order_no || alreadyApproved.id
    };
  }

  // 1. Check if user already submitted a pending deposit
  let pendingTx = localList.find((t: any) =>
    (t.status === "pending" || t.status === "processing") &&
    (String(t.transactionId || "").toUpperCase() === cleanTrxId ||
     String(t.order_no || "").toUpperCase() === cleanTrxId ||
     String(t.id || "").toUpperCase() === cleanTrxId)
  );

  // 2. Query Firestore deposits if not in local store
  if (!pendingTx) {
    try {
      const adminApp = getFirebaseAdmin();
      if (adminApp && Date.now() >= firestoreQuotaExceededUntil) {
        const db = adminApp.firestore();
        const snap = await Promise.race([
          db.collection("deposits")
            .where("transactionId", "==", cleanTrxId)
            .where("status", "==", "pending")
            .limit(1)
            .get(),
          new Promise<any>((_, reject) => setTimeout(() => reject(new Error("timeout")), 1500))
        ]).catch(() => null);

        if (snap && !snap.empty) {
          pendingTx = snap.docs[0].data();
        }
      }
    } catch (dbErr) {
      console.warn("[handleIncomingSmsPayload] Firestore query warning:", dbErr);
    }
  }

  // MATCH FOUND: Auto-Approve user deposit instantly!
  if (pendingTx && settings.autoApprove) {
    const targetOrderNo = pendingTx.order_no || pendingTx.id;
    const uid = pendingTx.uid;

    await approveAndCreditDeposit(targetOrderNo, paidAmount, uid);

    addToVerifiedPool({
      trxId: cleanTrxId,
      amount: paidAmount,
      provider: parsed.provider,
      senderPhone: parsed.senderPhone,
      rawText: rawMessage,
      receivedAt: new Date().toISOString()
    });
    claimPoolSms(cleanTrxId, targetOrderNo, uid);

    const logItem: SmsLog = {
      id: "sms_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
      rawText: rawMessage,
      sender: senderHint,
      provider: parsed.provider,
      trxId: cleanTrxId,
      amount: paidAmount,
      senderPhone: parsed.senderPhone,
      receivedAt: new Date().toISOString(),
      matched: true,
      matchedOrderNo: targetOrderNo,
      matchedUid: uid,
      autoApproved: true,
      status: "auto_approved",
      note: `অপেক্ষমান ডিপোজিট #${targetOrderNo} (${pendingTx.username || uid}) এর সাথে মিলে গেছে এবং তাৎক্ষণিক ৳${paidAmount} ক্রেডিট করা হয়েছে!`
    };
    saveSmsLog(logItem);

    return {
      success: true,
      status: "auto_approved",
      matched: true,
      autoApproved: true,
      order_no: targetOrderNo,
      amount: paidAmount,
      username: pendingTx.username,
      message: `ডিপোজিট #${targetOrderNo} সফলভাবে ভেরিফাই ও ইউজার (${pendingTx.username || "User"}) একাউন্টে ৳${paidAmount} যোগ করা হয়েছে!`
    };
  }

  // NO PENDING DEPOSIT YET: Store in verified pool
  addToVerifiedPool({
    trxId: cleanTrxId,
    amount: paidAmount,
    provider: parsed.provider,
    senderPhone: parsed.senderPhone,
    rawText: rawMessage,
    receivedAt: new Date().toISOString()
  });

  const logItem: SmsLog = {
    id: "sms_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
    rawText: rawMessage,
    sender: senderHint,
    provider: parsed.provider,
    trxId: cleanTrxId,
    amount: paidAmount,
    senderPhone: parsed.senderPhone,
    receivedAt: new Date().toISOString(),
    matched: false,
    autoApproved: false,
    status: "waiting_for_user",
    note: `ভেরিফাইড পুলে জমা রাখা হয়েছে। ইউজার এই TrxID (${cleanTrxId}) সাবমিট করলেই তাৎক্ষণিক স্বয়ংক্রিয়ভাবে ক্রেডিট হবে।`
  };
  saveSmsLog(logItem);

  return {
    success: true,
    status: "waiting_for_user",
    matched: false,
    inPool: true,
    trxId: cleanTrxId,
    amount: paidAmount,
    provider: parsed.provider,
    message: `এসএমএস সফলভাবে গৃহীত হয়েছে (TrxID: ${cleanTrxId}, টাকা: ৳${paidAmount})। ইউজার সাবমিট করলেই ৫ সেকেন্ডের মধ্যে অটো-ক্রেডিট হবে।`
  };
}

// SMS Webhook Routes (Supports POST & GET from Android SMS Forwarders)
app.post(["/api/sms/webhook", "/api/sms/incoming"], async (req, res) => {
  try {
    const payload = { ...req.query, ...(typeof req.body === "object" && req.body ? req.body : { message: req.body }) };
    const result = await handleIncomingSmsPayload(payload, false);
    if (result?.status === "unauthorized") {
      return res.status(401).json(result);
    }
    return res.json(result);
  } catch (err: any) {
    console.error("SMS Webhook POST error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.get(["/api/sms/webhook", "/api/sms/incoming"], async (req, res) => {
  try {
    const payload = req.query;
    const result = await handleIncomingSmsPayload(payload, false);
    if (result?.status === "unauthorized") {
      return res.status(401).json(result);
    }
    return res.json(result);
  } catch (err: any) {
    console.error("SMS Webhook GET error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Admin SMS Test Endpoint (Manual Paste & Auto-Approve)
app.post("/api/admin/sms-test", requireAdmin, async (req, res) => {
  try {
    const { message, sender } = req.body;
    if (!message || !String(message).trim()) {
      return res.status(400).json({ success: false, error: "মেসেজ লিখুন বা পেস্ট করুন।" });
    }
    const result = await handleIncomingSmsPayload({ message, sender: sender || "bKash" }, true);
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Admin SMS Logs & Pool Endpoint
app.get("/api/admin/sms-logs", requireAdmin, (req, res) => {
  const logs = getSmsLogs();
  const pool = getVerifiedSmsPool();
  const settings = getSmsSettings();
  res.json({
    success: true,
    settings,
    poolCount: pool.filter((x) => !x.claimed).length,
    totalLogs: logs.length,
    logs: logs.slice(0, 100),
    pool: pool.slice(0, 50)
  });
});

// Admin SMS Settings Update
app.post("/api/admin/sms-settings", requireAdmin, (req, res) => {
  const body = req.body || {};
  const safePatch: any = {};
  if (typeof body.enabled === "boolean") safePatch.enabled = body.enabled;
  if (typeof body.autoApprove === "boolean") safePatch.autoApprove = body.autoApprove;
  if (typeof body.allowAdminManualPaste === "boolean") safePatch.allowAdminManualPaste = body.allowAdminManualPaste;
  if (typeof body.secretKey === "string" && body.secretKey.trim().length >= 16) {
    safePatch.secretKey = body.secretKey.trim();
  }
  const updated = saveSmsSettings(safePatch);
  res.json({ success: true, settings: updated, message: "এসএমএস সেটিংস সংরক্ষিত হয়েছে।" });
});

// Admin SMS Instructions & Configuration
app.get("/api/admin/sms-instructions", requireAdmin, (req, res) => {
  const settings = getSmsSettings();
  const host = req.get("host") || "sn777.site";
  const protocol = req.protocol === "https" || req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
  const baseUrl = `${protocol}://${host}`;
  const webhookUrl = `${baseUrl}/api/sms/webhook?secret=${settings.secretKey}`;

  res.json({
    success: true,
    webhookUrl,
    method: "POST or GET",
    supportedApps: [
      { name: "SMS Forwarder", playStoreUrl: "https://play.google.com/store/apps/details?id=com.lanrenshen.smsforwarder" },
      { name: "MacroDroid", playStoreUrl: "https://play.google.com/store/apps/details?id=com.arlosoft.macrodroid" },
      { name: "Tasker", playStoreUrl: "https://play.google.com/store/apps/details?id=net.dinglisch.android.taskerm" }
    ],
    supportedFilters: ["bKash", "16247", "Nagad", "16167", "Rocket", "16216", "Upay"],
    sampleFormat: {
      postJson: { sender: "bKash", message: "You have received Tk 500.00 from 017xxxxxxxx. Ref . Fee Tk 0.00. Balance Tk 15,200.00. TrxID 9K38LS92 at 15/09/2026 21:05" },
      getQuery: `${webhookUrl}&sender=%from&message=%body`
    }
  });
});

// Dedicated HTML Web Dashboard for SMS Automation
app.get(["/admin/sms", "/sms-admin"], requireAdmin, (req, res) => {
  const settings = getSmsSettings();
  const host = req.get("host") || "sn777.site";
  const protocol = req.protocol === "https" || req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
  const baseUrl = `${protocol}://${host}`;
  const webhookUrl = `${baseUrl}/api/sms/webhook?secret=${settings.secretKey}`;

  const html = `<!DOCTYPE html>
<html lang="bn">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>SN777 - অটোমেটিক এসএমএস ডিপোজিট ভেরিফিকেশন</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  <style>
    body { background-color: #0b1120; font-family: system-ui, -apple-system, sans-serif; color: #f1f5f9; }
    .glass-card { background: rgba(15, 23, 42, 0.85); border: 1px solid rgba(255, 255, 255, 0.08); backdrop-filter: blur(12px); border-radius: 1rem; }
  </style>
</head>
<body class="min-h-screen p-3 md:p-6 pb-20">
  <div class="max-w-5xl mx-auto space-y-6">
    <!-- Header -->
    <div class="flex flex-col md:flex-row md:items-center justify-between gap-4 glass-card p-5">
      <div class="flex items-center gap-3">
        <div class="w-12 h-12 rounded-xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400 text-2xl">
          <i class="fa-solid fa-mobile-screen-button"></i>
        </div>
        <div>
          <h1 class="text-xl md:text-2xl font-black text-white flex items-center gap-2">
            অটো এসএমএস ডিপোজিট ভেরিফিকেশন
            <span class="text-xs bg-emerald-500/20 text-emerald-400 px-2.5 py-0.5 rounded-full font-bold border border-emerald-500/30">সচল</span>
          </h1>
          <p class="text-xs text-slate-400 mt-0.5">পার্সোনাল বিকাশ, নগদ ও রকেটে এসএমএস আসলে ইনস্ট্যান্ট অটো ভেরিফাই</p>
        </div>
      </div>
      <div class="flex items-center gap-2">
        <a href="/" class="bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold px-4 py-2.5 rounded-xl transition-all border border-slate-700 flex items-center gap-2">
          <i class="fa-solid fa-arrow-left"></i> গেমে ফিরুন
        </a>
      </div>
    </div>

    <!-- Quick Stats -->
    <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
      <div class="glass-card p-4 text-center">
        <span class="text-xs text-slate-400 font-bold block mb-1">মোট প্রাপ্ত SMS</span>
        <span id="stat-total" class="text-2xl md:text-3xl font-black text-white">0</span>
      </div>
      <div class="glass-card p-4 text-center">
        <span class="text-xs text-emerald-400 font-bold block mb-1">অটো-অ্যাপ্রুভড</span>
        <span id="stat-approved" class="text-2xl md:text-3xl font-black text-emerald-400">0</span>
      </div>
      <div class="glass-card p-4 text-center">
        <span class="text-xs text-cyan-400 font-bold block mb-1">পুলে অপেক্ষমান</span>
        <span id="stat-pool" class="text-2xl md:text-3xl font-black text-cyan-400">0</span>
      </div>
      <div class="glass-card p-4 text-center">
        <span class="text-xs text-amber-400 font-bold block mb-1">অটো মোড</span>
        <span id="stat-mode" class="text-sm md:text-base font-black text-amber-400">চালু (ON)</span>
      </div>
    </div>

    <!-- Webhook URL & Android Setup -->
    <div class="glass-card p-5 space-y-4">
      <div class="flex items-center justify-between border-b border-slate-800 pb-3">
        <h2 class="font-bold text-base text-white flex items-center gap-2">
          <i class="fa-solid fa-link text-emerald-400"></i> আপনার এসএমএস ওয়েবহুক ইউআরএল (Webhook URL)
        </h2>
        <span class="text-xs text-slate-400">ফোনের অ্যাপে এই লিঙ্ক দিন</span>
      </div>
      <div class="flex flex-col md:flex-row gap-2">
        <input id="webhook-url-input" type="text" readonly value="${escapeHtml(webhookUrl)}" class="flex-1 bg-slate-900 border border-slate-700 text-emerald-400 px-4 py-3 rounded-xl font-mono text-xs md:text-sm font-bold select-all focus:outline-none focus:border-emerald-500">
        <button onclick="copyWebhookUrl()" id="copy-btn" class="bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs md:text-sm px-6 py-3 rounded-xl transition-all shadow-lg active:scale-95 flex items-center justify-center gap-2">
          <i class="fa-solid fa-copy"></i> কপি করুন
        </button>
      </div>
      <div class="text-xs text-slate-400 bg-slate-900/60 p-3 rounded-xl border border-slate-800 space-y-1">
        <p class="text-slate-300 font-bold"><i class="fa-solid fa-circle-info text-cyan-400 mr-1"></i> কীভাবে পার্সোনাল সিমে অটো এসএমএস সেটআপ করবেন:</p>
        <p>১. আপনার যে ফোনে বিকাশ/নগদ সিমটি আছে, সেই ফোনে প্লে-স্টোর থেকে <b>"SMS Forwarder"</b> অথবা <b>"MacroDroid"</b> অ্যাপ ইন্সটল করুন।</p>
        <p>২. অ্যাপে ফরওয়ার্ড অপশনে <b>Webhook (HTTP POST/GET)</b> সিলেক্ট করে উপরের ইউআরএলটি পেস্ট করুন।</p>
        <p>৩. ফিল্টারে প্রেরক নাম দিন: <b>bKash, Nagad, 16247, 16167, Rocket</b>।</p>
        <p>৪. ব্যস! এখন থেকে পার্সোনাল নাম্বারে টাকা আসামাত্রই ফোন স্বয়ংক্রিয়ভাবে মেসেজ পাঠিয়ে ইউজারের একাউন্টে ব্যালেন্স যোগ করে দেবে।</p>
      </div>
    </div>

    <!-- Manual SMS Quick Paste Test -->
    <div class="glass-card p-5 space-y-4">
      <div class="flex items-center justify-between border-b border-slate-800 pb-3">
        <h2 class="font-bold text-base text-white flex items-center gap-2">
          <i class="fa-solid fa-bolt text-amber-400"></i> ম্যানুয়ালি SMS পেস্ট করে তাৎক্ষণিক অটো-অ্যাপ্রুভ
        </h2>
        <span class="text-xs text-slate-400">ফোন থেকে মেসেজ কপি করে এখানে দিন</span>
      </div>
      <div class="space-y-3">
        <textarea id="manual-sms-text" rows="3" placeholder="উদাহরণ: You have received Tk 500.00 from 017xxxxxxxx. Ref . Fee Tk 0.00. Balance Tk 15,200.00. TrxID 9K38LS92 at 16/09/2026..." class="w-full bg-slate-900 border border-slate-700 text-white p-3 rounded-xl text-xs md:text-sm placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-all font-mono"></textarea>
        <div class="flex flex-col sm:flex-row items-center justify-between gap-3">
          <div class="flex items-center gap-2">
            <span class="text-xs text-slate-400 font-bold">প্রোভাইডার:</span>
            <select id="manual-sender-select" class="bg-slate-900 border border-slate-700 text-xs text-white rounded-lg px-2.5 py-1.5 focus:outline-none">
              <option value="bKash">bKash (বিকাশ)</option>
              <option value="Nagad">Nagad (নগদ)</option>
              <option value="Rocket">Rocket (রকেট)</option>
              <option value="Upay">Upay (উপায়)</option>
            </select>
          </div>
          <button onclick="testManualSms()" id="test-btn" class="w-full sm:w-auto bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs md:text-sm px-6 py-2.5 rounded-xl transition-all shadow-lg active:scale-95 flex items-center justify-center gap-2">
            <i class="fa-solid fa-check-double"></i> যাচাই ও অটো-অ্যাপ্রুভ করুন
          </button>
        </div>
      </div>
      <div id="test-result-box" class="hidden p-3 rounded-xl text-xs border font-mono"></div>
    </div>

    <!-- Live SMS Logs Feed -->
    <div class="glass-card p-5 space-y-4">
      <div class="flex items-center justify-between border-b border-slate-800 pb-3">
        <h2 class="font-bold text-base text-white flex items-center gap-2">
          <i class="fa-solid fa-list-check text-cyan-400"></i> লাইভ এসএমএস হিস্ট্রি ও ট্র্যাকিং
        </h2>
        <button onclick="loadLogs()" class="text-xs text-cyan-400 hover:text-cyan-300 flex items-center gap-1 font-bold">
          <i class="fa-solid fa-arrows-rotate"></i> রিফ্রেশ
        </button>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-left text-xs">
          <thead>
            <tr class="border-b border-slate-800 text-slate-400 uppercase tracking-wider text-[11px]">
              <th class="py-2.5 px-3">সময়</th>
              <th class="py-2.5 px-3">প্রোভাইডার</th>
              <th class="py-2.5 px-3">TrxID</th>
              <th class="py-2.5 px-3">টাকার পরিমাণ</th>
              <th class="py-2.5 px-3">প্রেরক ফোন</th>
              <th class="py-2.5 px-3">স্ট্যাটাস</th>
              <th class="py-2.5 px-3">অর্ডার / ইউজার</th>
            </tr>
          </thead>
          <tbody id="logs-table-body" class="divide-y divide-slate-800/60 font-mono">
            <tr>
              <td colspan="7" class="py-6 text-center text-slate-500">ডাটা লোড হচ্ছে...</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>

  <script>
    function escHtml(s) {
      return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    const adminUrlToken = new URLSearchParams(location.search).get('token') || '';
    function adminHeaders(extra) {
      return Object.assign({}, adminUrlToken ? { Authorization: 'Bearer ' + adminUrlToken } : {}, extra || {});
    }

    function copyWebhookUrl() {
      const input = document.getElementById("webhook-url-input");
      input.select();
      navigator.clipboard.writeText(input.value);
      const btn = document.getElementById("copy-btn");
      const original = btn.innerHTML;
      btn.innerHTML = '<i class="fa-solid fa-check"></i> কপি হয়েছে!';
      btn.classList.replace("bg-emerald-600", "bg-green-600");
      setTimeout(() => {
        btn.innerHTML = original;
        btn.classList.replace("bg-green-600", "bg-emerald-600");
      }, 2000);
    }

    async function loadLogs() {
      try {
        const res = await fetch("/api/admin/sms-logs", { headers: adminHeaders() });
        const data = await res.json();
        if (!data.success) return;

        // Stats
        document.getElementById("stat-total").textContent = data.totalLogs || 0;
        document.getElementById("stat-pool").textContent = data.poolCount || 0;
        
        const autoApprovedCount = (data.logs || []).filter(x => x.status === "auto_approved").length;
        document.getElementById("stat-approved").textContent = autoApprovedCount;

        const tbody = document.getElementById("logs-table-body");
        if (!data.logs || data.logs.length === 0) {
          tbody.innerHTML = '<tr><td colspan="7" class="py-6 text-center text-slate-500">এখনো কোনো এসএমএস পাওয়া যায়নি। উপরে ম্যানুয়ালি পেস্ট করে টেস্ট করুন অথবা ফোনে ফরোয়ার্ডার সেট করুন।</td></tr>';
          return;
        }

        tbody.innerHTML = data.logs.map(log => {
          let badge = '';
          if (log.status === 'auto_approved') {
            badge = '<span class="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 px-2 py-0.5 rounded text-[10px] font-bold">✓ অটো-অ্যাপ্রুভড</span>';
          } else if (log.status === 'waiting_for_user') {
            badge = '<span class="bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 px-2 py-0.5 rounded text-[10px] font-bold">⏳ পুলে জমা</span>';
          } else if (log.status === 'already_used') {
            badge = '<span class="bg-blue-500/20 text-blue-400 border border-blue-500/30 px-2 py-0.5 rounded text-[10px] font-bold">ইতিমধ্যে ব্যবহৃত</span>';
          } else {
            badge = '<span class="bg-slate-500/20 text-slate-400 border border-slate-500/30 px-2 py-0.5 rounded text-[10px] font-bold">আনপার্সড</span>';
          }

          const providerColor = log.provider === 'bkash' ? 'text-pink-400' : (log.provider === 'nagad' ? 'text-amber-400' : 'text-purple-400');
          const timeStr = log.receivedAt ? new Date(log.receivedAt).toLocaleTimeString('bn-BD', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '-';

          return \`<tr class="hover:bg-slate-800/40 transition-colors">
            <td class="py-2.5 px-3 text-slate-400 text-[11px]">\${escHtml(timeStr)}</td>
            <td class="py-2.5 px-3 font-bold uppercase \${providerColor}">\${escHtml(log.provider || 'bKash')}</td>
            <td class="py-2.5 px-3 text-white font-bold">\${escHtml(log.trxId || '-')}</td>
            <td class="py-2.5 px-3 text-emerald-400 font-bold">\${log.amount ? '৳ ' + escHtml(log.amount) : '-'}</td>
            <td class="py-2.5 px-3 text-slate-300">\${escHtml(log.senderPhone || '-')}</td>
            <td class="py-2.5 px-3">\${badge}</td>
            <td class="py-2.5 px-3 text-slate-300 text-[11px]">\${log.matchedOrderNo ? '#' + escHtml(log.matchedOrderNo) : escHtml(log.note || '-')}</td>
          </tr>\`;
        }).join('');
      } catch (e) {
        console.error("Error fetching SMS logs:", e);
      }
    }

    async function testManualSms() {
      const text = document.getElementById("manual-sms-text").value.trim();
      const sender = document.getElementById("manual-sender-select").value;
      const resultBox = document.getElementById("test-result-box");
      const btn = document.getElementById("test-btn");

      if (!text) {
        resultBox.classList.remove("hidden");
        resultBox.classList.add("bg-red-950/60", "border-red-500/40", "text-red-300");
        resultBox.textContent = "দয়া করে মেসেজের টেক্সট লিখুন বা পেস্ট করুন।";
        return;
      }

      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner animate-spin"></i> যাচাই হচ্ছে...';

      try {
        const res = await fetch("/api/admin/sms-test", {
          method: "POST",
          headers: adminHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ message: text, sender: sender })
        });
        const data = await res.json();

        resultBox.classList.remove("hidden", "bg-emerald-950/60", "border-emerald-500/40", "text-emerald-300", "bg-red-950/60", "border-red-500/40", "text-red-300", "bg-cyan-950/60", "border-cyan-500/40", "text-cyan-300");

        if (data.status === "auto_approved") {
          resultBox.classList.add("bg-emerald-950/60", "border-emerald-500/40", "text-emerald-300");
          resultBox.innerHTML = \`<p class="font-bold text-sm">✓ সফলভাবে অটো-অ্যাপ্রুভ হয়েছে!</p>
            <p class="mt-1">অর্ডার নং: #\${escHtml(data.order_no)} | ইউজার: \${escHtml(data.username || 'User')} | টাকার পরিমাণ: ৳\${escHtml(data.amount)}</p>\`;
        } else if (data.status === "waiting_for_user") {
          resultBox.classList.add("bg-cyan-950/60", "border-cyan-500/40", "text-cyan-300");
          resultBox.innerHTML = \`<p class="font-bold text-sm">ℹ এসএমএস ভেরিফাইড পুলে জমা হয়েছে!</p>
            <p class="mt-1">TrxID: <b>\${escHtml(data.trxId)}</b> | টাকা: <b>৳\${escHtml(data.amount)}</b></p>
            <p class="text-slate-400 mt-1">ইউজার এই TrxID দিয়ে সাবমিট করলেই তার ব্যালেন্স সাথে সাথে যোগ হবে।</p>\`;
        } else {
          resultBox.classList.add("bg-amber-950/60", "border-amber-500/40", "text-amber-300");
          resultBox.innerHTML = \`<p class="font-bold">\${escHtml(data.message || 'মেসেজ প্রসেস হয়েছে')}</p>\`;
        }

        loadLogs();
      } catch (err) {
        resultBox.classList.remove("hidden");
        resultBox.classList.add("bg-red-950/60", "border-red-500/40", "text-red-300");
        resultBox.textContent = "ত্রুটি: " + err.message;
      } finally {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-check-double"></i> যাচাই ও অটো-অ্যাপ্রুভ করুন';
      }
    }

    // Initial load & Polling
    loadLogs();
    setInterval(loadLogs, 5000);
  </script>
</body>
</html>`;

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(html);
});

// Verify Payment Endpoint
app.post("/api/verify-payment", requireAuth, async (req: any, res) => {
  try {
    const { order_no, transactionId } = req.body;
    if (!order_no && !transactionId) {
      return res.status(400).json({ error: "Missing order_no or transactionId", success: false, status: "failed" });
    }
    const cleanOrderNo = String(order_no || transactionId).trim();
    let db = null;
    try {
      const adminApp = getFirebaseAdmin();
      if (adminApp) db = adminApp.firestore();
    } catch(e) {}

    let depositData: any = null;
    const localList = getLocalTransactions();
    const localItem = localList.find((x: any) => (
      x.order_no === cleanOrderNo ||
      x.id === cleanOrderNo ||
      x.depositNo === cleanOrderNo ||
      x.gopayMchOrderNo === cleanOrderNo ||
      x.gopayOrderNo === cleanOrderNo ||
      x.tradeNo === cleanOrderNo ||
      (transactionId && x.transactionId && String(x.transactionId).toUpperCase() === String(transactionId).toUpperCase())
    ));
    if (localItem) {
      depositData = { ...localItem };
    }

    if (db && (!depositData || depositData.status !== "approved") && Date.now() >= firestoreQuotaExceededUntil) {
      try {
        // 1. Direct get
        let dSnap = await Promise.race([
          db.collection("deposits").doc(cleanOrderNo).get(),
          new Promise<any>((_, reject) => setTimeout(() => reject(new Error("timeout")), 1500))
        ]).catch(() => null);

        if (dSnap && dSnap.exists) {
          depositData = { ...depositData, ...dSnap.data() };
        } else {
          // 2. Query by order_no field
          let qSnap = await Promise.race([
            db.collection("deposits").where("order_no", "==", cleanOrderNo).limit(1).get(),
            new Promise<any>((_, reject) => setTimeout(() => reject(new Error("timeout")), 1500))
          ]).catch(() => null);

          if (qSnap && !qSnap.empty) {
            depositData = { ...depositData, ...qSnap.docs[0].data() };
          } else if (transactionId) {
            let tSnap = await Promise.race([
              db.collection("deposits").where("transactionId", "==", transactionId).limit(1).get(),
              new Promise<any>((_, reject) => setTimeout(() => reject(new Error("timeout")), 1500))
            ]).catch(() => null);

            if (tSnap && !tSnap.empty) {
              depositData = { ...depositData, ...tSnap.docs[0].data() };
            }
          }
        }
      } catch (dbErr) {
        console.warn("[verify-payment] Firestore read warning:", dbErr);
      }
    }

    if (!depositData) {
      return res.json({
        success: false,
        status: "failed",
        error: "ভুল ট্রানজ্যাকশন আইডি! কোনো রেকর্ড পাওয়া যায়নি।",
        amount: 0,
        finalCredit: 0
      });
    }

    if (!isOwnedByAuth(req.auth, depositData.uid, depositData.username)) {
      return res.status(403).json({ success: false, status: "failed", error: "Forbidden" });
    }

    let isApproved = depositData.status === "approved" || depositData.status === "success" || depositData.credited === true;

    // Automatic Verification Check: If pending, check if a verified SMS is waiting in the pool!
    if (!isApproved) {
      const candidateTrxId = String(depositData.transactionId || depositData.order_no || cleanOrderNo || "").toUpperCase().trim();
      const matchedSms = findMatchingSmsInPool(candidateTrxId, depositData.amount);
      if (matchedSms && !matchedSms.claimed) {
        console.log(`[verify-payment] Found matching verified SMS in pool for TrxID: ${candidateTrxId}! Auto-approving immediately!`);
        await approveAndCreditDeposit(cleanOrderNo, matchedSms.amount || depositData.amount, depositData.uid);
        claimPoolSms(candidateTrxId, cleanOrderNo, depositData.uid);

        const refreshedList = getLocalTransactions();
        const refreshedItem = refreshedList.find((x: any) => (x.order_no === cleanOrderNo || x.id === cleanOrderNo));
        if (refreshedItem) depositData = { ...depositData, ...refreshedItem };
        isApproved = true;
      }
    }

    // Guarantee that if deposit is approved, user balance is credited!
    if (isApproved && depositData && depositData.balanceCredited !== true) {
      console.log(`[verify-payment] Deposit #${cleanOrderNo} is approved but balance was not credited. Crediting now...`);
      const creditRes = await approveAndCreditDeposit(cleanOrderNo, Number(depositData.amount || depositData.finalCredit || 0), depositData.uid);
      if (creditRes) depositData = { ...depositData, ...creditRes };
    }

    const isPending = !isApproved && (depositData.status === "pending" || depositData.status === "processing");
    const currentStatus = isApproved ? "approved" : (isPending ? "pending" : "failed");

    res.json({
      success: isApproved,
      status: currentStatus,
      order_no: cleanOrderNo,
      amount: depositData?.amount || 0,
      finalCredit: depositData?.finalCredit || depositData?.amount || 0,
      newBalance: depositData?.newBalance || null,
      serverBalanceUpdated: Boolean(depositData?.serverBalanceUpdated),
      needsClientCredit: Boolean(depositData?.needsClientCredit && !depositData?.clientCreditApplied),
      clientCreditAmount: Number(depositData?.clientCreditAmount || depositData?.finalCredit || depositData?.amount || 0),
      message: isApproved ? "পেমেন্ট সফলভাবে ভেরিফাই ও ক্রেডিট করা হয়েছে।" : (isPending ? "পেমেন্ট প্রক্রিয়াধীন রয়েছে..." : "পেমেন্ট ব্যর্থ বা বাতিল হয়েছে।")
    });
  } catch (err: any) {
    console.error("Payment verification endpoint error:", err);
    res.status(500).json({ error: err.message, success: false, status: "failed" });
  }
});

// Auto Check User Deposits Endpoint
// Validate Manual / Direct TrxID Endpoint
app.post("/api/validate-manual-deposit", requireAuth, async (req: any, res) => {
  try {
    const { uid, transactionId, order_no, amount } = req.body;
    if (uid && !isOwnedByAuth(req.auth, String(uid))) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }
    const cleanTxId = String(transactionId || order_no || "").trim();
    if (!cleanTxId) {
      return res.status(400).json({ success: false, error: "ট্রানজ্যাকশন আইডি প্রদান করুন।" });
    }

    // 1. Fake / Bad Format Check (Minimum 8 chars, alphanumeric, no repetitive chars)
    if (cleanTxId.length < 8 || !/^[a-zA-Z0-9_-]+$/.test(cleanTxId) || /^(.)\1+$/.test(cleanTxId)) {
      return res.status(400).json({
        success: false,
        error: "ভুল বা ফেক ট্রানজ্যাকশন আইডি! ফরম্যাট সঠিক নয় (কমপক্ষে ৮ অক্ষরের সঠিক ট্রানজ্যাকশন আইডি দিন)।"
      });
    }

    let db = null;
    try {
      const adminApp = getFirebaseAdmin();
      if (adminApp) db = adminApp.firestore();
    } catch (e) {}

    // 2. Strict 1-Time Usage / Duplicate Check across Database
    if (db && Date.now() >= firestoreQuotaExceededUntil) {
      try {
        const querySnap = await Promise.race([
          db.collection("deposits")
            .where("transactionId", "==", cleanTxId)
            .limit(10)
            .get(),
          new Promise<any>((_, reject) => setTimeout(() => reject(new Error("timeout")), 1500))
        ]).catch(() => null);

        if (querySnap && !querySnap.empty) {
          for (const doc of querySnap.docs) {
            if (doc.id !== order_no) {
              const d = doc.data();
              if (d.status === "approved" || d.status === "success" || d.credited === true) {
                return res.status(400).json({
                  success: false,
                  error: "এই ট্রানজ্যাকশন আইডিটি ইতিমধ্যে ব্যবহার করা হয়েছে এবং ব্যালেন্স যুক্ত হয়েছে! একই আইডি বারবার ব্যবহার করা সম্ভব নয়।"
                });
              } else if (d.status === "pending") {
                return res.status(400).json({
                  success: false,
                  error: "এই ট্রানজ্যাকশন আইডি দিয়ে ইতিমধ্যে একটি ডিপোজিট রিকোয়েস্ট অপেক্ষমান রয়েছে।"
                });
              }
            }
          }
        }

        const queryOrderSnap = await Promise.race([
          db.collection("deposits")
            .where("order_no", "==", cleanTxId)
            .limit(10)
            .get(),
          new Promise<any>((_, reject) => setTimeout(() => reject(new Error("timeout")), 1500))
        ]).catch(() => null);

        if (queryOrderSnap && !queryOrderSnap.empty) {
          for (const doc of queryOrderSnap.docs) {
            if (doc.id !== order_no) {
              const d = doc.data();
              if (d.status === "approved" || d.status === "success" || d.credited === true) {
                return res.status(400).json({
                  success: false,
                  error: "এই ট্রানজ্যাকশন আইডিটি ইতিমধ্যে ব্যবহার করা হয়েছে এবং ব্যালেন্স যুক্ত হয়েছে!"
                });
              }
            }
          }
        }
      } catch (dbErr) {
        console.warn("[validate-manual-deposit] Firestore duplicate check warning:", dbErr);
      }
    }

    // Check local transaction store for duplicates
    const localList = getLocalTransactions();
    const isDupApproved = localList.some((x: any) => 
      x.id !== order_no && x.order_no !== order_no &&
      (x.transactionId === cleanTxId || x.order_no === cleanTxId || x.id === cleanTxId) &&
      (x.status === "approved" || x.credited === true)
    );

    if (isDupApproved) {
      return res.status(400).json({
        success: false,
        error: "এই ট্রানজ্যাকশন আইডিটি ইতিমধ্যে ব্যবহার করা হয়েছে এবং ব্যালেন্স যুক্ত হয়েছে!"
      });
    }

    const matchedSms = findMatchingSmsInPool(cleanTxId);
    return res.json({
      success: true,
      autoMatchReady: !!matchedSms,
      smsAmount: matchedSms ? matchedSms.amount : null,
      message: matchedSms
        ? `এসএমএস পাওয়া গেছে (৳${matchedSms.amount})! সাবমিট করলেই তাৎক্ষণিক ব্যালেন্স যোগ হবে।`
        : "ট্রানজ্যাকশন আইডি বৈধ এবং গ্রহণ করা হয়েছে।"
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Admin Approve Deposit Endpoint (Strict 1-Time Credit Lock)
// Admin Approve Deposit Endpoint (Dual-layer resilience)
app.post("/api/admin/approve-deposit", requireAdmin, async (req, res) => {
  try {
    const { order_no, doc_id, uid: reqUid, username: reqUsername, amount } = req.body;
    const cleanOrderNo = String(order_no || doc_id || "").trim();
    if (!cleanOrderNo) {
      return res.status(400).json({ success: false, error: "Missing order_no or doc_id" });
    }

    const localList = getLocalTransactions();
    const existing = localList.find((t) => t.id === cleanOrderNo || t.order_no === cleanOrderNo);
    
    let requestedAmount = (existing && Number(existing.amount)) || Number(amount) || 0;
    if (requestedAmount <= 0 || !Number.isFinite(requestedAmount)) {
      return res.status(400).json({ success: false, error: "Invalid deposit amount" });
    }
    let finalCredit = getDepositFinalCredit(requestedAmount, existing?.bonusOption).finalCredit;
    let uid = reqUid || (existing && existing.uid) || "";
    let username = reqUsername || (existing && (existing.username || existing.accountHolder)) || "";

    if (existing) {
      if ((existing.status === "approved" || existing.credited === true) && existing.balanceCredited === true) {
        return res.json({ success: true, message: "এই ট্রানজ্যাকশনটি ইতিমধ্যেই অ্যাপ্রুভ করা রয়েছে।", amount: requestedAmount, finalCredit: finalCredit });
      }
    }

    // Save locally immediately (keep balanceCredited false until approveAndCreditDeposit runs safely)
    const approvedTx = {
      ...(existing || {}),
      id: cleanOrderNo,
      order_no: cleanOrderNo,
      uid: uid,
      username: username,
      amount: requestedAmount,
      finalCredit: finalCredit,
      status: "approved",
      credited: true,
      balanceCredited: Boolean(existing?.balanceCredited),
      type: "deposit",
      updatedAt: new Date().toISOString(),
      processedAt: new Date().toISOString()
    };
    saveLocalTransaction(approvedTx);

    // Fast response
    res.json({
      success: true,
      message: "ডিপোজিট সফলভাবে অ্যাপ্রুভ করা হয়েছে।",
      amount: requestedAmount,
      finalCredit: finalCredit
    });

    // Background Safe Credit & Firebase Sync via approveAndCreditDeposit (never overwrites balance on 429)
    (async () => {
      try {
        await approveAndCreditDeposit(cleanOrderNo, finalCredit || requestedAmount, uid);
      } catch (e) {}
    })();
  } catch (err: any) {
    if (!res.headersSent) res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/reject-deposit", requireAdmin, async (req, res) => {
  try {
    const { order_no, doc_id, reason, uid: reqUid } = req.body;
    const cleanOrderNo = String(order_no || doc_id || "").trim();
    if (!cleanOrderNo) {
      return res.status(400).json({ success: false, error: "Missing order_no" });
    }

    const localList = getLocalTransactions();
    const existing = localList.find((t) => t.id === cleanOrderNo || t.order_no === cleanOrderNo);
    let uid = reqUid || (existing && existing.uid) || "";

    const wasCredited = existing && (existing.status === "approved" || existing.credited === true);
    const creditedAmount = wasCredited ? Number(existing.finalCredit || existing.amount || 0) : 0;

    // Save locally immediately as rejected/cancelled
    saveLocalTransaction({
      ...(existing || {}),
      id: cleanOrderNo,
      order_no: cleanOrderNo,
      status: "rejected",
      cancelled: true,
      credited: false,
      rejectReason: reason || "ভুল বা ফেক ট্রানজ্যাকশন আইডি",
      type: "deposit",
      updatedAt: new Date().toISOString(),
      processedAt: new Date().toISOString()
    });

    if (uid && wasCredited && creditedAmount > 0) {
      const curLocalBal = getLocalUserBalanceExact(uid);
      if (curLocalBal !== null) {
        updateLocalUserBalance(uid, Math.max(0, curLocalBal - creditedAmount).toFixed(2), 0, true, `ডিপোজিট বাতিল -৳${creditedAmount} (${cleanOrderNo})`);
      }
      recalculateUserDepositStats(uid);
    }

    res.json({ success: true, message: "ডিপোজিট রিজেক্ট/বাতিল করা হয়েছে।" });

    (async () => {
      try {
        const db = getFirestoreDb();
        if (!uid && db && Date.now() >= firestoreQuotaExceededUntil) {
          const depDoc = await db.collection("deposits").doc(cleanOrderNo).get().catch((e: any) => {
            if (isFirestoreQuotaError(e)) markFirestoreQuotaBlocked(e);
            return null;
          });
          if (depDoc && depDoc.exists) uid = depDoc.data()?.uid || "";
        }

        const rejectPayload = {
          status: "rejected",
          cancelled: true,
          credited: false,
          rejectReason: reason || "ভুল বা ফেক ট্রানজ্যাকশন আইডি",
          updatedAt: new Date().toISOString(),
          processedAt: new Date().toISOString(),
          ...(uid && { uid }),
          ...(doc_id && { doc_id })
        };

        const batchTasks: Promise<any>[] = [
          safeFirestoreSet("deposits", cleanOrderNo, rejectPayload),
          safeFirestoreSet("transactions", cleanOrderNo, rejectPayload)
        ];
        if (uid) {
          batchTasks.push(safeFirestoreSet(`users/${uid}/history`, cleanOrderNo, rejectPayload));
          if (wasCredited && creditedAmount > 0) {
            if (db && Date.now() >= firestoreQuotaExceededUntil) {
              const userRef = db.collection("users").doc(uid);
              const userSnap = await userRef.get().catch((e: any) => {
                if (isFirestoreQuotaError(e)) markFirestoreQuotaBlocked(e);
                return null;
              });
              if (userSnap && userSnap.exists) {
                const uData = userSnap.data() || {};
                const curBal = parseFloat(String(uData.balance || "0").replace(/,/g, "")) || 0;
                const newBal = Math.max(0, curBal - creditedAmount).toFixed(2);
                const stats = recalculateUserDepositStats(uid);
                batchTasks.push(safeFirestoreSet("users", uid, {
                  balance: newBal,
                  totalDeposited: stats.totalDeposited,
                  approvedDepositsCount: stats.approvedDepositsCount,
                  updatedAt: new Date().toISOString()
                }));
              } else {
                batchTasks.push(safeFirestoreSet("users", uid, { __deltaBalance: -creditedAmount, updatedAt: new Date().toISOString() }));
              }
            } else {
              batchTasks.push(safeFirestoreSet("users", uid, { __deltaBalance: -creditedAmount, updatedAt: new Date().toISOString() }));
            }
          }
        }
        await Promise.allSettled(batchTasks);
      } catch (e) {}
    })();
  } catch (err: any) {
    if (!res.headersSent) res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/approve-withdrawal", requireAdmin, async (req, res) => {
  try {
    const { id, doc_id, withdrawNo, uid: reqUid } = req.body;
    const cleanId = String(id || doc_id || withdrawNo || "").trim();
    if (!cleanId) return res.status(400).json({ success: false, error: "Missing withdrawal id" });

    const localList = getLocalTransactions();
    const existing = localList.find((t) => t.id === cleanId || t.withdrawNo === cleanId);
    let uid = reqUid || (existing && existing.uid) || "";

    saveLocalTransaction({
      ...(existing || {}),
      id: cleanId,
      withdrawNo: cleanId,
      uid: uid,
      status: "approved",
      type: "withdraw",
      updatedAt: new Date().toISOString(),
      processedAt: new Date().toISOString()
    });

    res.json({ success: true, message: "উইথড্র অ্যাপ্রুভ হয়েছে।" });

    (async () => {
      try {
        const payload = {
          status: "approved",
          updatedAt: new Date().toISOString(),
          processedAt: new Date().toISOString(),
          description: "উইথড্র সফলভাবে সম্পন্ন হয়েছে (সাকসেসফুল)"
        };
        const batchTasks: Promise<any>[] = [
          safeFirestoreSet("withdrawals", cleanId, payload),
          safeFirestoreSet("transactions", cleanId, payload)
        ];
        if (uid) {
          batchTasks.push(safeFirestoreSet(`users/${uid}/history`, cleanId, payload));
        }
        await Promise.allSettled(batchTasks);
      } catch (e) {}
    })();
  } catch (err: any) {
    if (!res.headersSent) res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/reject-withdrawal", requireAdmin, async (req, res) => {
  try {
    const { id, doc_id, withdrawNo, serialNo, uid: reqUid, username: reqUsername, amount, reason } = req.body || {};
    const authHeader = String(req.headers.authorization || "");
    const authToken = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";

    const rawDocId = String(doc_id || id || withdrawNo || "").trim();
    const cleanWithdrawNo = String(withdrawNo || doc_id || id || "").trim();
    const cleanId = rawDocId || cleanWithdrawNo;
    if (!cleanId) return res.status(400).json({ success: false, error: "Missing withdrawal id" });

    const localList = getLocalTransactions();
    const existing = localList.find((t: any) =>
      t.id === cleanId ||
      t.id === cleanWithdrawNo ||
      t.withdrawNo === cleanId ||
      t.withdrawNo === cleanWithdrawNo ||
      t.order_no === cleanId ||
      (serialNo !== undefined && serialNo !== "" && Number(t.serialNo) === Number(serialNo) && (!reqUid || t.uid === reqUid) && (t.type === "withdraw" || !!t.withdrawNo))
    );
    const targetDocId = String(existing?.id || cleanId);

    let fsWthDoc: Record<string, any> | null = null;
    if ((!existing || !existing.uid || !existing.amount) && Date.now() >= firestoreQuotaExceededUntil) {
      fsWthDoc =
        await firestoreRestGet("withdrawals", targetDocId, DEFAULT_FS_DB_ID, authToken).catch(() => null) ||
        await firestoreRestGet("transactions", targetDocId, DEFAULT_FS_DB_ID, authToken).catch(() => null);
    }

    let uid = String(reqUid || existing?.uid || fsWthDoc?.uid || "").trim();
    let resolvedUsername = String(reqUsername || existing?.username || fsWthDoc?.username || "").trim();
    const localStore = getLocalUsersStore();
    if ((!uid || isGenericUid(uid)) && resolvedUsername) {
      const unameLow = resolvedUsername.toLowerCase();
      const matched = localStore[unameLow] || Object.values<any>(localStore).find((u: any) => u && String(u.username || "").toLowerCase() === unameLow);
      if (matched && (matched.uid || matched.id)) {
        uid = String(matched.uid || matched.id).trim();
      }
    }
    if (!resolvedUsername && uid) {
      const uRec = localStore[uid] || localStore[uid.toLowerCase()];
      if (uRec?.username) resolvedUsername = String(uRec.username).trim();
    }

    const refundAmount = Number(amount) || Number(existing?.amount) || Number(fsWthDoc?.amount) || 0;
    const auditLogs = getBalanceAuditLog();
    const auditAlreadyRefunded = auditLogs.some((l: any) =>
      String(l.note || "").includes(targetDocId) && String(l.note || "").includes("রিফান্ড")
    );
    const alreadyMarkedRejected = Boolean(
      existing && (existing.status === "rejected" || existing.status === "cancelled" || existing.cancelled === true)
    );
    const alreadyRefunded = Boolean(
      existing?.refunded === true ||
      existing?.refundedAt ||
      fsWthDoc?.refunded === true ||
      fsWthDoc?.refundedAt ||
      (alreadyMarkedRejected && existing?.refunded !== false && auditAlreadyRefunded)
    );

    const nowIso = new Date().toISOString();
    const rejectReason = reason || "উইথড্র বাতিল করা হয়েছে এবং ব্যালেন্স ফেরত দেওয়া হয়েছে";
    const description = "আপনার উইথড্র রিকোয়েস্টটি বাতিল করা হয়েছে এবং ব্যালেন্স ফেরত দেওয়া হয়েছে।";

    // Resolve current balance across local store, BigBang sandbox wallet, and Firestore
    const curLocalBal = uid
      ? (getLocalUserBalanceExact(uid) ?? (resolvedUsername ? getLocalUserBalanceExact(resolvedUsername.toLowerCase()) : null))
      : (resolvedUsername ? getLocalUserBalanceExact(resolvedUsername.toLowerCase()) : null);
    const localRec = uid
      ? (localStore[uid] || (resolvedUsername ? localStore[resolvedUsername.toLowerCase()] : null) || null)
      : null;

    const bdtPerUsd = getBigBangBdtPerUsd();
    const bbKeys = [
      uid,
      uid ? `sn_${uid}` : "",
      resolvedUsername,
      resolvedUsername ? `sn_${resolvedUsername}` : ""
    ].filter(Boolean);
    let bbBal: number | null = null;
    let bbUpdatedMs = 0;
    for (const bk of bbKeys) {
      const w = bigbangSandboxWallets.get(bk);
      if (w && Number.isFinite(Number(w.usdBalance))) {
        const bbMatchesSeed = Math.abs(Number(w.usdBalance) - bdtToUsd(w.lastSeededBdt, bdtPerUsd)) < 0.005;
        bbBal = bbMatchesSeed ? Number(w.lastSeededBdt) : Math.round(Number(w.usdBalance) * bdtPerUsd * 100) / 100;
        bbUpdatedMs = Date.parse(String(w.updatedAt || "")) || 0;
        break;
      }
    }

    let fsUserBal: number | null = null;
    let fsActivityMs = 0;
    const db = getFirestoreDb();
    if (uid && !isGenericUid(uid) && Date.now() >= firestoreQuotaExceededUntil) {
      try {
        let fsUserData: any = null;
        if (db) {
          const userSnap = await Promise.race([
            db.collection("users").doc(uid).get(),
            new Promise<any>((_, r) => setTimeout(() => r(new Error("timeout")), 1500))
          ]).catch(() => null);
          if (userSnap && userSnap.exists) fsUserData = userSnap.data();
        }
        if (!fsUserData) {
          fsUserData =
            await firestoreRestGet("users", uid, DEFAULT_FS_DB_ID, authToken).catch(() => null) ||
            (CUSTOM_FS_DB_ID !== DEFAULT_FS_DB_ID
              ? await firestoreRestGet("users", uid, CUSTOM_FS_DB_ID, authToken).catch(() => null)
              : null);
        }
        if (fsUserData) {
          fsUserBal = parseBalNum(fsUserData.balance);
          fsActivityMs = getDocBalanceTs(fsUserData);
          if (!resolvedUsername && fsUserData.username) {
            resolvedUsername = String(fsUserData.username).trim();
          }
        }
      } catch (e: any) {
        if (isFirestoreQuotaError(e)) markFirestoreQuotaBlocked(e);
      }
    }

    const localTxTs = getDocBalanceTs(localRec);
    let baseBal = 0;
    let balanceAuthoritative = false;
    if (bbBal !== null && bbUpdatedMs > localTxTs + 50 && bbUpdatedMs >= fsActivityMs) {
      baseBal = bbBal;
      balanceAuthoritative = true;
    } else if (curLocalBal !== null && (fsUserBal === null || localTxTs >= fsActivityMs)) {
      baseBal = curLocalBal;
      balanceAuthoritative = true;
    } else if (fsUserBal !== null) {
      baseBal = fsUserBal;
      balanceAuthoritative = true;
    } else if (curLocalBal !== null) {
      baseBal = curLocalBal;
      balanceAuthoritative = true;
    }

    let newBalNum = baseBal;
    let newBalStr = baseBal.toFixed(2);
    const shouldRefund = !alreadyRefunded && Boolean(uid) && refundAmount > 0;

    if (shouldRefund) {
      newBalNum = Number((baseBal + refundAmount).toFixed(2));
      newBalStr = newBalNum.toFixed(2);

      updateLocalUserBalance(uid, newBalStr, 0, true, `উইথড্র বাতিল রিফান্ড +৳${refundAmount} (${targetDocId})`);
      saveLocalUserStore(uid, {
        ...(resolvedUsername ? { username: resolvedUsername } : {}),
        balance: newBalStr,
        userBalance: newBalStr,
        mainBalance: newBalStr,
        _forceBalance: true,
        lastNexusTxAt: Date.now(),
        updatedAt: nowIso
      });

      const nextBbUsd = bdtToUsd(newBalNum, bdtPerUsd);
      let bbChanged = false;
      for (const bk of bbKeys) {
        if (bigbangSandboxWallets.has(bk)) {
          bigbangSandboxWallets.set(bk, {
            usdBalance: nextBbUsd,
            lastSeededBdt: newBalNum,
            updatedAt: nowIso
          });
          bbChanged = true;
        }
      }
      if (bbChanged) saveBigBangSandboxWallets();

      const cachedU = cachedUsersList.find((u: any) => u.id === uid || u.uid === uid);
      if (cachedU) {
        cachedU.balance = newBalStr;
        cachedU.userBalance = newBalStr;
        cachedU.mainBalance = newBalStr;
        cachedU.updatedAt = nowIso;
      }
      const trackedU = onlineUsersTracker.get(uid);
      if (trackedU) {
        trackedU.balance = newBalStr;
        onlineUsersTracker.set(uid, trackedU);
      }
    }

    const updatedWthDoc = {
      ...(existing || {}),
      id: targetDocId,
      order_no: existing?.order_no || targetDocId,
      withdrawNo: existing?.withdrawNo || cleanWithdrawNo || targetDocId,
      ...(serialNo !== undefined && serialNo !== "" ? { serialNo: Number(serialNo) || serialNo } : {}),
      uid,
      ...(resolvedUsername ? { username: resolvedUsername } : {}),
      amount: refundAmount || Number(existing?.amount || 0),
      status: "rejected",
      cancelled: true,
      refunded: shouldRefund || alreadyRefunded,
      refundAmount: refundAmount || Number(existing?.refundAmount || 0),
      refundedAt: (shouldRefund || alreadyRefunded) ? (existing?.refundedAt || nowIso) : undefined,
      rejectReason,
      description,
      type: "withdraw",
      updatedAt: nowIso,
      processedAt: nowIso
    };

    saveLocalTransaction(updatedWthDoc);

    const wthFsPayload = {
      status: "rejected",
      cancelled: true,
      refunded: shouldRefund || alreadyRefunded,
      refundAmount: updatedWthDoc.refundAmount,
      ...(updatedWthDoc.refundedAt ? { refundedAt: updatedWthDoc.refundedAt } : {}),
      rejectReason,
      description,
      updatedAt: nowIso,
      processedAt: nowIso
    };

    const fsWriteTasks: Promise<boolean>[] = [
      safeFirestoreSet("withdrawals", targetDocId, wthFsPayload),
      safeFirestoreSet("transactions", targetDocId, wthFsPayload),
      firestoreRestPatch("withdrawals", targetDocId, wthFsPayload, DEFAULT_FS_DB_ID, authToken),
      firestoreRestPatch("transactions", targetDocId, wthFsPayload, DEFAULT_FS_DB_ID, authToken)
    ];
    if (uid) {
      fsWriteTasks.push(
        safeFirestoreSet(`users/${uid}/history`, targetDocId, wthFsPayload),
        firestoreRestPatch(`users/${uid}/history`, targetDocId, wthFsPayload, DEFAULT_FS_DB_ID, authToken)
      );
    }

    let firestoreUserUpdated = false;
    if (shouldRefund && balanceAuthoritative && uid && !isGenericUid(uid)) {
      const userBalPayload = {
        balance: newBalStr,
        userBalance: newBalStr,
        mainBalance: newBalStr,
        balanceUpdatedAt: nowIso,
        updatedAt: nowIso
      };
      const userResults = await Promise.allSettled([
        safeFirestoreSet("users", uid, userBalPayload),
        firestoreRestPatch("users", uid, userBalPayload, DEFAULT_FS_DB_ID, authToken),
        CUSTOM_FS_DB_ID !== DEFAULT_FS_DB_ID
          ? firestoreRestPatch("users", uid, userBalPayload, CUSTOM_FS_DB_ID, authToken)
          : Promise.resolve(false)
      ]);
      firestoreUserUpdated = userResults.some((r) => r.status === "fulfilled" && r.value === true);
    }

    await Promise.allSettled(fsWriteTasks);

    return res.json({
      success: true,
      refunded: shouldRefund,
      alreadyRefunded,
      refundAmount,
      uid,
      username: resolvedUsername,
      newBalance: newBalStr,
      balanceAuthoritative,
      firestoreUserUpdated,
      withdraw: updatedWthDoc,
      message: alreadyRefunded
        ? "উইথড্র আগেই বাতিল ও ব্যালেন্স ফেরত দেওয়া হয়েছে।"
        : "উইথড্র রিজেক্ট/বাতিল করা হয়েছে এবং ব্যালেন্স ফেরত দেওয়া হয়েছে।"
    });
  } catch (err: any) {
    if (!res.headersSent) res.status(500).json({ success: false, error: err.message });
  }
});


const lastAutoCheckFirestoreMap = new Map<string, number>();

app.post("/api/auto-check-user-deposits", requireAuth, async (req: any, res) => {
  try {
    const requestedUid = String(req.body?.uid || "").trim();
    if (requestedUid && !isOwnedByAuth(req.auth, requestedUid)) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }
    const uid = req.auth.isAdmin && requestedUid ? requestedUid : req.auth.uid;
    const hasPendingOrder = req.body?.hasPendingOrder;
    if (!uid) return res.status(400).json({ error: "Missing uid" });
    const db = getFirestoreDb();
    const customDb = getCustomFirestoreDb();

    const results: any[] = [];
    const processedOrders = new Set<string>();
    let hasLocalPendingOrNeedsCredit = Boolean(hasPendingOrder);
    let didCreditAny = false;

    // 1. Process Local Transactions
    try {
      const localList = getLocalTransactions();
      for (const t of localList) {
        if (t.uid === uid && t.type === "deposit") {
          const orderKey = String(t.order_no || t.id || "");
          if (t.status === "pending" || t.status === "processing" || (t.needsClientCredit && !t.clientCreditApplied)) {
            hasLocalPendingOrNeedsCredit = true;
          }
          // If pending, check if a matching SMS arrived in verified pool (Manual deposits ONLY, NOT GoPay gateway)
          if ((t.status === "pending" || t.status === "processing") && t.gateway !== "gopay") {
            const candTrx = String(t.transactionId || "").trim().toUpperCase();
            if (candTrx && !candTrx.startsWith("ORD") && candTrx.length >= 6) {
              const matched = findMatchingSmsInPool(candTrx, t.amount);
              if (matched && !matched.claimed) {
                console.log(`[auto-check-user-deposits] Found matching SMS in pool for ${candTrx}! Auto-approving manual deposit #${orderKey}!`);
                await approveAndCreditDeposit(orderKey, matched.amount || t.amount, uid);
                claimPoolSms(candTrx, orderKey, uid);
                didCreditAny = true;
              }
            }
          }

          // Refresh reference from local store after potential credit
          const latestTx = getLocalTransactions().find((x: any) => (x.order_no === orderKey || x.id === orderKey)) || t;
          if ((latestTx.status === "approved" || latestTx.credited === true) && latestTx.type === "deposit") {
            let creditedTx = latestTx;
            if (latestTx.balanceCredited !== true) {
              const cRes = await approveAndCreditDeposit(orderKey, Number(latestTx.amount || latestTx.finalCredit || 0), uid);
              if (cRes) creditedTx = cRes;
              didCreditAny = true;
            }
            if (!processedOrders.has(orderKey)) {
              processedOrders.add(orderKey);
              const isUnnotified = creditedTx.notified === false || (creditedTx.notified !== true && creditedTx.notified !== "true");
              const stillNeedsClientCredit = Boolean(creditedTx.needsClientCredit && !creditedTx.clientCreditApplied);
              if (isUnnotified || stillNeedsClientCredit) {
                if (isUnnotified) {
                  creditedTx.notified = true;
                  saveLocalTransaction(creditedTx);
                }
                results.push({
                  order_no: orderKey,
                  result: {
                    success: true,
                    status: "approved",
                    amount: Number(creditedTx.amount || 0),
                    finalCredit: Number(creditedTx.finalCredit || creditedTx.amount || 0),
                    newBalance: creditedTx.newBalance || null,
                    serverBalanceUpdated: Boolean(creditedTx.serverBalanceUpdated),
                    needsClientCredit: stillNeedsClientCredit,
                    clientCreditAmount: Number(creditedTx.clientCreditAmount || creditedTx.finalCredit || creditedTx.amount || 0)
                  }
                });
              }
            }
          }
        }
      }
    } catch (localErr) {
      console.warn("[auto-check-user-deposits] Local check error:", localErr);
    }

    let userDocData: any = null;
    let fetchedFromFirestore = false;

    // 2. Process Firestore Deposits (strictly throttled to protect daily Firestore free-tier read quota!)
    const now = Date.now();
    const lastFsCheck = lastAutoCheckFirestoreMap.get(uid) || 0;
    const shouldQueryFirestore =
      now >= firestoreQuotaExceededUntil &&
      (hasLocalPendingOrNeedsCredit || now - lastFsCheck >= 180000);

    if (shouldQueryFirestore && (db || customDb)) {
      lastAutoCheckFirestoreMap.set(uid, now);
      try {
        const activeDb = db || customDb;
        const depSnap = await Promise.race([
          activeDb.collection("deposits").where("uid", "==", uid).limit(10).get(),
          new Promise<any>((_, reject) => setTimeout(() => reject(new Error("timeout")), 1500))
        ]).catch(() => null);

        if (depSnap && !depSnap.empty) {
          for (const doc of depSnap.docs) {
            const parsed = doc.data();
            const order_no = doc.id;

            // If pending in Firestore, check if matching SMS is in pool (Manual deposits ONLY, NOT GoPay gateway)
            if ((parsed.status === "pending" || parsed.status === "processing") && parsed.gateway !== "gopay") {
              const candTrx = String(parsed.transactionId || "").trim().toUpperCase();
              if (candTrx && !candTrx.startsWith("ORD") && candTrx.length >= 6) {
                const matched = findMatchingSmsInPool(candTrx, parsed.amount);
                if (matched && !matched.claimed) {
                  console.log(`[auto-check-user-deposits] Firestore matching SMS in pool for ${candTrx}! Auto-approving manual deposit #${order_no}!`);
                  await approveAndCreditDeposit(order_no, matched.amount || parsed.amount, uid);
                  claimPoolSms(candTrx, order_no, uid);
                  parsed.status = "approved";
                  parsed.notified = false;
                  didCreditAny = true;
                }
              }
            }

            const isApproved = parsed.status === "approved" || parsed.status === "success" || parsed.credited === true;
            let creditRes: any = null;
            if (isApproved && parsed.balanceCredited !== true) {
              creditRes = await approveAndCreditDeposit(order_no, Number(parsed.amount || parsed.finalCredit || 0), uid);
              didCreditAny = true;
            }

            const mergedParsed = creditRes ? { ...parsed, ...creditRes } : parsed;
            const isUnnotified = mergedParsed.notified === false || (mergedParsed.notified !== true && mergedParsed.notified !== "true");
            const stillNeedsClientCredit = Boolean(mergedParsed.needsClientCredit && !mergedParsed.clientCreditApplied);

            if (isApproved && (isUnnotified || stillNeedsClientCredit) && !processedOrders.has(order_no)) {
              processedOrders.add(order_no);
              const finalCredit = Number(mergedParsed.finalCredit) || Number(mergedParsed.creditedAmount) || Number(mergedParsed.amount) || 0;
              const amount = Number(mergedParsed.amount) || finalCredit;
              results.push({
                order_no,
                result: {
                  success: true,
                  status: "approved",
                  amount,
                  finalCredit,
                  newBalance: mergedParsed.newBalance || null,
                  serverBalanceUpdated: Boolean(mergedParsed.serverBalanceUpdated),
                  needsClientCredit: stillNeedsClientCredit,
                  clientCreditAmount: Number(mergedParsed.clientCreditAmount || finalCredit)
                }
              });
              if (isUnnotified) {
                doc.ref.update({ notified: true }).catch(() => {});
              }
            }
          }
        }

        if (didCreditAny || results.length > 0 || hasLocalPendingOrNeedsCredit) {
          const uSnap = await Promise.race([
            activeDb.collection("users").doc(uid).get(),
            new Promise<any>((_, reject) => setTimeout(() => reject(new Error("timeout")), 1500))
          ]).catch(() => null);
          if (uSnap && uSnap.exists) {
            userDocData = uSnap.data();
            fetchedFromFirestore = true;
          }
        }
      } catch (err: any) {}
    }

    if (!userDocData && (didCreditAny || results.length > 0) && Date.now() >= firestoreQuotaExceededUntil) {
      try {
        const restUser = await firestoreRestGet("users", uid, DEFAULT_FS_DB_ID)
          || (CUSTOM_FS_DB_ID !== DEFAULT_FS_DB_ID ? await firestoreRestGet("users", uid, CUSTOM_FS_DB_ID) : null);
        if (restUser && (restUser.balance !== undefined || restUser.username)) {
          userDocData = restUser;
          fetchedFromFirestore = true;
        }
      } catch (e) {}
    }

    const accurateStats = recalculateUserDepositStats(uid);
    const localExactBal = getLocalUserBalanceExact(uid);
    const localStoreCheck = getLocalUsersStore();
    const activeLocal = localStoreCheck[uid] || localStoreCheck[uid.toLowerCase()] || (userDocData?.username && localStoreCheck[userDocData.username]);

    if (!userDocData) {
      if (activeLocal || localExactBal !== null) {
        userDocData = {
          uid,
          ...(localExactBal !== null ? { balance: localExactBal.toFixed(2) } : (activeLocal?.balance !== undefined ? { balance: String(activeLocal.balance) } : {})),
          totalDeposited: accurateStats.totalDeposited,
          approvedDepositsCount: accurateStats.approvedDepositsCount,
          username: activeLocal?.username || "User",
          userFromFallback: true
        };
      } else {
        // Never synthesize a fake 777 balance when both Firestore and local store have no record!
        userDocData = {
          uid,
          balanceUnavailable: true,
          totalDeposited: accurateStats.totalDeposited,
          approvedDepositsCount: accurateStats.approvedDepositsCount
        };
      }
    } else {
      userDocData.totalDeposited = accurateStats.totalDeposited;
      userDocData.approvedDepositsCount = accurateStats.approvedDepositsCount;
      const numLocal = localExactBal ?? (parseBalNum(activeLocal?.balance) ?? 0);
      const numFs = parseBalNum(userDocData.balance) ?? 0;
      if (numLocal > numFs) {
        userDocData.balance = numLocal.toFixed(2);
      }
      if (!fetchedFromFirestore) {
        userDocData.userFromFallback = true;
      }
    }

    return res.json({ success: true, results, user: userDocData });
  } catch (e: any) {
    return res.json({ success: true, results: [], user: null });
  }
});

// Endpoint to dismiss deposit notification so user is only notified once
app.post("/api/dismiss-deposit-notification", requireAuth, async (req: any, res) => {
  try {
    const { order_no, orderId, id } = req.body || {};
    const targetOrder = String(order_no || orderId || id || "").trim();
    if (targetOrder) {
      const localList = getLocalTransactions();
      const t = localList.find((x: any) => x.id === targetOrder || x.order_no === targetOrder);
      if (t) {
        if (!isOwnedByAuth(req.auth, t.uid, t.username)) {
          return res.status(403).json({ success: false, error: "Forbidden" });
        }
        t.notified = true;
        saveLocalTransaction(t);
      } else if (!req.auth.isAdmin) {
        return res.status(404).json({ success: false, error: "Order not found" });
      }
      try {
        const adminApp = getFirebaseAdmin();
        if (adminApp) {
          const db = adminApp.firestore();
          await db.collection("deposits").doc(targetOrder).set({ notified: true }, { merge: true }).catch(() => {});
        }
      } catch (fbErr) {}
    }
    return res.json({ success: true, dismissed: targetOrder });
  } catch (err: any) {
    return res.json({ success: false, error: err.message });
  }
});




// --- GoPay Payment Gateway Integration (Pay-in) ---
// Capture Endpoint: POST https://mch.go-pay.cyou/pay.php
// Documentation & Testing UI: /gopay or /admin/gopay

function renderGoPayPortalHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>GoPay Pay-in Integration Diagnostics</title>
  <style>
    body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background: #0f172a; color: #e2e8f0; padding: 24px; }
    .wrap { max-width: 920px; margin: 0 auto; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 14px; padding: 20px; margin-bottom: 18px; }
    h1 { margin: 0 0 6px; font-size: 20px; color: #f8fafc; }
    h2 { margin: 0 0 12px; font-size: 15px; color: #93c5fd; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #334155; }
    th { color: #94a3b8; font-weight: 600; }
    code { background: #0f172a; padding: 2px 6px; border-radius: 6px; color: #38bdf8; }
    .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 10px; }
    .btn { background: #0284c7; color: #fff; border: 0; border-radius: 8px; padding: 9px 14px; font-weight: 600; cursor: pointer; }
    .btn:hover { background: #0369a1; }
    .btn-tab { background: #0f172a; color: #94a3b8; border: 1px solid #334155; border-radius: 8px; padding: 7px 12px; font-weight: 600; cursor: pointer; }
    .btn-tab.active { background: #0284c7; color: #fff; border-color: #0284c7; }
    select, input { background: #0f172a; color: #f8fafc; border: 1px solid #334155; border-radius: 8px; padding: 8px 10px; font-size: 13px; }
    pre { background: #020617; padding: 12px; border-radius: 10px; overflow: auto; font-size: 12px; color: #cbd5e1; margin-top: 12px; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <h1>GoPay Deposit Integration (Pay-in)</h1>
      <div>Capture Endpoint: <code>POST https://mch.go-pay.cyou/pay.php</code> &middot; App ID: <code>${GOPAY_APP_ID}</code></div>
    </div>
    <div class="card">
      <h2>Gateway Actions & Live Pay-in Test</h2>
      <div class="row">
        <button class="btn" onclick="runCheck('/api/gopay/ping')">Ping Gateway</button>
        <button class="btn" onclick="runCheck('/api/gopay/balance')">Check Merchant Balance</button>
        <button class="btn" onclick="runCheck('/api/gopay/specs')">View Pay-in Specs</button>
        <button class="btn" onclick="runSimulateWebhook()">Simulate Webhook</button>
      </div>
      <div class="row">
        <select id="testPayType">
          <option value="2202">2202 — bKash (Min 500)</option>
          <option value="2201">2201 — Nagad (Min 200)</option>
        </select>
        <input id="testAmount" type="number" value="500" min="200" step="1" placeholder="Amount (BDT)" />
        <button class="btn" onclick="runTestCapture()">Test Live Capture</button>
      </div>
      <pre id="out">Click a button to test the live GoPay server-side integration...</pre>
    </div>
    <div class="card">
      <h2>Deposit Integration Code Examples</h2>
      <div class="row">
        <button class="btn-tab active" onclick="showLang('php', this)">PHP</button>
        <button class="btn-tab" onclick="showLang('node', this)">Node.js</button>
        <button class="btn-tab" onclick="showLang('python', this)">Python</button>
        <button class="btn-tab" onclick="showLang('curl', this)">cURL</button>
        <button class="btn" style="margin-left:auto" onclick="copyExample()">Copy Code</button>
      </div>
      <pre id="codeOut"></pre>
    </div>
    <div class="card">
      <h2>Pay-in Response JSON Payload Examples</h2>
      <div style="font-size:12px;color:#34d399;font-weight:700;margin-bottom:4px;">200 OK SUCCESS</div>
      <pre>{
  "respCode": "SUCCESS",
  "tradeMsg": "request success",
  "payUrl": "https://mch.go-pay.cyou/checkout.php?tradeNo=GP202608042000001234",
  "pay_url": "https://mch.go-pay.cyou/checkout.php?tradeNo=GP202608042000001234",
  "tradeNo": "GP202608042000001234",
  "signType": "MD5",
  "sign": "a0aafd9a10f927479c69a49bbfe60669"
}</pre>
      <div style="font-size:12px;color:#f87171;font-weight:700;margin:12px 0 4px;">400 FAIL</div>
      <pre>{
  "respCode": "FAIL",
  "tradeMsg": "Signature verification failed"
}</pre>
    </div>
    <div class="card">
      <h2>Pay-in Request Parameters</h2>
      <table>
        <thead><tr><th>Parameter</th><th>Type</th><th>Required</th><th>Description</th></tr></thead>
        <tbody>
          <tr><td><code>app_id</code></td><td>String</td><td>Yes</td><td>Unique merchant App ID</td></tr>
          <tr><td><code>mch_order_no</code></td><td>String</td><td>Yes</td><td>Unique order reference generated by platform</td></tr>
          <tr><td><code>trade_amount</code></td><td>Integer</td><td>Yes</td><td>Transaction volume in BDT</td></tr>
          <tr><td><code>pay_type</code></td><td>String</td><td>Yes</td><td>2201 (Nagad) or 2202 (bKash)</td></tr>
          <tr><td><code>goods_name</code></td><td>String</td><td>Yes</td><td>BKASH or NAGAD</td></tr>
          <tr><td><code>notify_url</code></td><td>String</td><td>Yes</td><td>Webhook callback URL</td></tr>
          <tr><td><code>page_url</code></td><td>String</td><td>Yes</td><td>Browser redirect target after payment</td></tr>
          <tr><td><code>mch_return_msg</code></td><td>String</td><td>Yes</td><td>Custom metadata returned with webhook</td></tr>
          <tr><td><code>order_date</code></td><td>String</td><td>Yes</td><td>YYYY-MM-DD HH:MM:SS</td></tr>
          <tr><td><code>sign</code></td><td>String</td><td>Yes</td><td>MD5 Hex signature</td></tr>
          <tr><td><code>sign_type</code></td><td>String</td><td>Yes</td><td>MD5</td></tr>
        </tbody>
      </table>
    </div>
    <div class="card">
      <h2>MD5 Signature Calculation &amp; Callback Listener (Webhook)</h2>
      <ol style="font-size:13px;line-height:1.7;padding-left:18px;margin:0 0 14px;color:#cbd5e1;">
        <li>Omit <code>sign</code>, <code>sign_type</code>, and <code>signType</code> keys.</li>
        <li>Sort all remaining parameters alphabetically by key (A-Z) using <code>ksort</code>.</li>
        <li>Format as raw query string <code>key1=value1&amp;key2=value2</code> (omit null or empty values).</li>
        <li>Append secret merchant key at the end as <code>&amp;key=YOUR_SECRET_KEY</code>.</li>
        <li>Compute lowercase MD5 hex digest.</li>
      </ol>
      <table>
        <thead><tr><th>Callback Parameter</th><th>Description</th></tr></thead>
        <tbody>
          <tr><td><code>tradeResult</code></td><td>Status flag. <code>1</code> confirms successful user capture.</td></tr>
          <tr><td><code>mchId</code></td><td>Your unique merchant App ID string.</td></tr>
          <tr><td><code>mchOrderNo</code></td><td>Your original <code>mch_order_no</code> tracking reference.</td></tr>
          <tr><td><code>amount</code></td><td>Successfully captured amount.</td></tr>
          <tr><td><code>sign</code></td><td>MD5 authentication signature computed with your secret merchant key.</td></tr>
        </tbody>
      </table>
      <div style="font-size:12px;color:#94a3b8;margin-top:10px;">Webhook endpoint: <code>POST /gopay_notify.php</code> (returns lowercase <code>success</code> on verified capture or <code>fail</code>).</div>
    </div>
  </div>
  <script>
    const CODE_EXAMPLES = {
      php: \`<?php
$gatewayUrl = "https://mch.go-pay.cyou/pay.php";
$secretKey  = getenv("GOPAY_SECRET_KEY") ?: "YOUR_SECRET_KEY";

$postData = [
    'app_id'         => '${GOPAY_APP_ID}',
    'mch_order_no'   => 'ORD_' . time(),
    'trade_amount'   => '500',
    'pay_type'       => '2202', // 2202=bKash, 2201=Nagad
    'goods_name'     => 'BKASH',
    'notify_url'     => 'https://sn777.site/gopay_notify.php',
    'page_url'       => 'https://sn777.site/return',
    'mch_return_msg' => 'InvoiceRef_12',
    'order_date'     => date('Y-m-d H:i:s')
];

ksort($postData);
$signStr = "";
foreach ($postData as $k => $v) {
    if ($v !== '' && $v !== null) {
        $signStr .= $k . "=" . $v . "&";
    }
}
$signStr .= "key=" . $secretKey;
$postData['sign'] = md5($signStr);
$postData['sign_type'] = 'MD5';

$ch = curl_init($gatewayUrl);
curl_setopt($ch, CURLOPT_POST, true);
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
curl_setopt($ch, CURLOPT_HTTPHEADER, ['Content-Type: application/x-www-form-urlencoded']);
curl_setopt($ch, CURLOPT_POSTFIELDS, http_build_query($postData));
$response = curl_exec($ch);
curl_close($ch);

$res = json_decode($response, true);
if ($res && $res['respCode'] === 'SUCCESS') {
    header("Location: " . ($res['payUrl'] ?? $res['payInfo']));
    exit;
}
echo "Gateway Error: " . ($res['tradeMsg'] ?? 'Connection Failed');
?>\`,
      node: \`import crypto from "crypto";

const gatewayUrl = "https://mch.go-pay.cyou/pay.php";
const secretKey = process.env.GOPAY_SECRET_KEY || "YOUR_SECRET_KEY";

const params = {
  app_id: "${GOPAY_APP_ID}",
  mch_order_no: "ORD_" + Math.floor(Date.now() / 1000),
  trade_amount: 500,
  pay_type: "2202", // 2202=bKash, 2201=Nagad
  goods_name: "BKASH",
  notify_url: "https://sn777.site/gopay_notify.php",
  page_url: "https://sn777.site/return",
  mch_return_msg: "InvoiceRef_12",
  order_date: new Date().toISOString().replace("T", " ").slice(0, 19)
};

const signStr = Object.keys(params)
  .filter((k) => params[k] !== "" && params[k] !== null && params[k] !== undefined)
  .sort()
  .map((k) => k + "=" + params[k])
  .join("&") + "&key=" + secretKey;

const body = new URLSearchParams({
  ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
  sign: crypto.createHash("md5").update(signStr, "utf8").digest("hex").toLowerCase(),
  sign_type: "MD5"
});

const res = await fetch(gatewayUrl, {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: body.toString()
});
const data = await res.json();
console.log(data.respCode === "SUCCESS" ? data.payUrl || data.payInfo : data.tradeMsg);\`,
      python: \`import hashlib, os, time, urllib.parse, urllib.request, json
from datetime import datetime

gateway_url = "https://mch.go-pay.cyou/pay.php"
secret_key = os.environ.get("GOPAY_SECRET_KEY", "YOUR_SECRET_KEY")

params = {
    "app_id": "${GOPAY_APP_ID}",
    "mch_order_no": f"ORD_{int(time.time())}",
    "trade_amount": "500",
    "pay_type": "2202",  # 2202=bKash, 2201=Nagad
    "goods_name": "BKASH",
    "notify_url": "https://sn777.site/gopay_notify.php",
    "page_url": "https://sn777.site/return",
    "mch_return_msg": "InvoiceRef_12",
    "order_date": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
}

sign_str = "&".join(f"{k}={params[k]}" for k in sorted(params) if params[k]) + f"&key={secret_key}"
params["sign"] = hashlib.md5(sign_str.encode("utf-8")).hexdigest().lower()
params["sign_type"] = "MD5"

req = urllib.request.Request(
    gateway_url,
    data=urllib.parse.urlencode(params).encode("utf-8"),
    headers={"Content-Type": "application/x-www-form-urlencoded"},
    method="POST",
)
with urllib.request.urlopen(req, timeout=15) as resp:
    res = json.loads(resp.read().decode("utf-8"))
    print(res.get("payUrl") or res.get("payInfo") or res.get("tradeMsg"))\`,
      curl: \`# Compute lowercase MD5 of sorted query string + "&key=YOUR_SECRET_KEY", then POST:
curl -X POST "https://mch.go-pay.cyou/pay.php" \\\\
  -H "Content-Type: application/x-www-form-urlencoded" \\\\
  --data-urlencode "app_id=${GOPAY_APP_ID}" \\\\
  --data-urlencode "mch_order_no=ORD_1795608400" \\\\
  --data-urlencode "trade_amount=500" \\\\
  --data-urlencode "pay_type=2202" \\\\
  --data-urlencode "goods_name=BKASH" \\\\
  --data-urlencode "notify_url=https://sn777.site/gopay_notify.php" \\\\
  --data-urlencode "page_url=https://sn777.site/return" \\\\
  --data-urlencode "mch_return_msg=InvoiceRef_12" \\\\
  --data-urlencode "order_date=2026-11-25 12:00:00" \\\\
  --data-urlencode "sign=YOUR_COMPUTED_MD5_HEX" \\\\
  --data-urlencode "sign_type=MD5"\`
    };
    let activeLang = 'php';
    function showLang(lang, btn) {
      activeLang = lang;
      document.querySelectorAll('.btn-tab').forEach(b => b.classList.remove('active'));
      if (btn) btn.classList.add('active');
      document.getElementById('codeOut').textContent = CODE_EXAMPLES[lang] || '';
    }
    function copyExample() {
      const txt = document.getElementById('codeOut').textContent;
      if (navigator.clipboard) navigator.clipboard.writeText(txt).catch(() => {});
    }
    async function runCheck(url) {
      const out = document.getElementById('out');
      out.textContent = 'Loading ' + url + '...';
      try {
        const res = await fetch(url);
        const data = await res.json();
        out.textContent = JSON.stringify(data, null, 2);
      } catch (e) {
        out.textContent = String(e);
      }
    }
    async function runTestCapture() {
      const out = document.getElementById('out');
      const payType = document.getElementById('testPayType').value;
      const amount = Number(document.getElementById('testAmount').value || 500);
      const goodsName = payType === '2201' ? 'NAGAD' : 'BKASH';
      out.textContent = 'Sending POST /api/gopay/test-capture (' + goodsName + ' ' + amount + ' BDT)...';
      try {
        const res = await fetch('/api/gopay/test-capture', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pay_type: payType, goods_name: goodsName, trade_amount: amount })
        });
        const data = await res.json();
        out.textContent = JSON.stringify(data, null, 2);
      } catch (e) {
        out.textContent = String(e);
      }
    }
    async function runSimulateWebhook() {
      const out = document.getElementById('out');
      out.textContent = 'Simulating signed POST /gopay_notify.php webhook...';
      try {
        const res = await fetch('/api/gopay/simulate-webhook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ order_no: 'ORD_DEMO_' + Date.now(), amount: 500, mch_return_msg: 'test_user_101' })
        });
        const data = await res.json();
        out.textContent = JSON.stringify(data, null, 2);
      } catch (e) {
        out.textContent = String(e);
      }
    }
    showLang('php');
  </script>
</body>
</html>`;
}

// Interactive GoPay Documentation & Diagnostics Portal
app.get(["/gopay", "/admin/gopay", "/developer/gopay", "/gopay-tester"], requireAdmin, (req, res) => {
  return res.send(renderGoPayPortalHtml());
});

// Calculate GoPay MD5 Hex Validation Signature (API helper - never accepts or exposes secret_key)
app.post("/api/gopay/calculate-sign", requireAdmin, (req, res) => {
  try {
    const params = req.body?.params || req.body || {};
    const { sign, signStr } = calculateGoPaySignDetails(params, GOPAY_SECRET_KEY);
    return res.json({
      success: true,
      sign,
      signStr: signStr.replace(/&key=[^&]+$/, "&key=***"),
      sign_type: "MD5"
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Send Real/Test Capture Request to GoPay (Capture Endpoint tester)
app.post("/api/gopay/test-capture", requireAdmin, async (req, res) => {
  try {
    const {
      trade_amount,
      amount: bodyAmount,
      pay_type,
      goods_name,
      order_no,
      mch_order_no,
      mch_return_msg,
      notify_url,
      page_url,
      order_date
    } = req.body || {};

    const isAllowedUrl = (u: any) => {
      try {
        const parsed = new URL(String(u || "").trim());
        const h = parsed.hostname.toLowerCase();
        return parsed.protocol === "https:" && (h === "sn777.site" || h === "www.sn777.site" || h.endsWith(".run.app"));
      } catch {
        return false;
      }
    };

    const payload = buildGoPayPayload({
      app_id: GOPAY_APP_ID,
      secret_key: GOPAY_SECRET_KEY,
      order_no: mch_order_no || order_no || generateCleanOrderId(),
      trade_amount: trade_amount ?? bodyAmount ?? 500,
      pay_type: pay_type || "2202",
      goods_name: goods_name || "BKASH",
      notify_url: isAllowedUrl(notify_url) ? String(notify_url).trim() : "https://sn777.site/gopay_notify.php",
      page_url: isAllowedUrl(page_url) ? String(page_url).trim() : "https://sn777.site/return",
      mch_return_msg: mch_return_msg || "test_user_101",
      order_date
    });

    const result = await sendGoPayCaptureRequest(payload);
    return res.status(result.success ? 200 : 400).json({
      ...result,
      sentPayload: payload.fullParams,
      signStr: payload.signStr.replace(/&key=[^&]+$/, "&key=***"),
      sign: payload.sign
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Ping Gateway Health Check
app.get("/api/gopay/ping", requireAdmin, async (req, res) => {
  try {
    const start = Date.now();
    const probe = await fetch(GOPAY_API_URL, {
      method: "GET",
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(5000)
    }).catch(e => ({ status: 523, text: () => Promise.resolve(e.message) }));
    
    return res.json({
      httpStatus: probe.status,
      elapsedMs: Date.now() - start,
      endpoint: GOPAY_API_URL
    });
  } catch (err: any) {
    return res.json({ httpStatus: 0, error: err.message });
  }
});

// Return Specifications JSON
app.get("/api/gopay/specs", requireAdmin, (req, res) => {
  return res.json({
    baseUrl: GOPAY_BASE_URL,
    endpoint: GOPAY_API_URL,
    balanceEndpoint: GOPAY_BALANCE_URL,
    method: "POST",
    contentType: "application/x-www-form-urlencoded",
    credentials: {
      app_id: { description: "Your unique App ID string (e.g., GP_47479521)", value: GOPAY_APP_ID },
      secret_key: { description: "Your private key. Used to calculate MD5 hashes on backend.", confidential: true }
    },
    parameters: [
      { name: "app_id", type: "String", required: true, description: "Your unique App ID string." },
      { name: "mch_order_no", type: "String", required: true, description: "Unique order reference generated by your platform." },
      { name: "trade_amount", type: "Integer", required: true, description: "Transaction volume in BDT (৳)." },
      { name: "pay_type", type: "String", required: true, description: "Select Channel: 2201 (Nagad) or 2202 (bKash)." },
      { name: "goods_name", type: "String", required: true, description: "Method string: BKASH or NAGAD." },
      { name: "notify_url", type: "String", required: true, description: "Callback script URL to receive webhooks on payment." },
      { name: "page_url", type: "String", required: true, description: "Browser redirect target destination after payment." },
      { name: "mch_return_msg", type: "String", required: true, description: "Custom metadata returned with callback webhooks." },
      { name: "order_date", type: "String", required: true, description: "Datetime string in YYYY-MM-DD HH:MM:SS format." },
      { name: "sign", type: "String", required: true, description: "Calculated MD5 Hex validation signature." },
      { name: "sign_type", type: "String", required: true, description: "Use: MD5." }
    ]
  });
});

// Simulate Webhook Callback (/gopay_notify.php simulation)
app.post("/api/gopay/simulate-webhook", requireAdmin, async (req, res) => {
  try {
    const { order_no, amount, mch_return_msg } = req.body || {};
    const orderNo = order_no || ("ORD" + Date.now());
    const tradeAmount = Number(amount) || 500;
    const tradeNo = "TN" + Date.now();

    const callbackParams: Record<string, any> = {
      mchOrderNo: orderNo,
      mch_order_no: orderNo,
      amount: String(tradeAmount),
      trade_amount: String(tradeAmount),
      tradeResult: "1",
      tradeNo: tradeNo,
      trade_no: tradeNo,
      mch_return_msg: mch_return_msg || "test_user_101",
      sign_type: "MD5"
    };

    const sign = generateGoPaySign(callbackParams, GOPAY_SECRET_KEY);
    callbackParams.sign = sign;

    // Trigger local notify endpoint
    const notifyRes = await fetch("http://localhost:3000/gopay_notify.php", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(callbackParams).toString()
    });

    const notifyText = await notifyRes.text();
    return res.json({
      success: notifyText.trim() === "success",
      gatewayResponse: notifyText,
      callbackPayload: callbackParams,
      sign
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Main GoPay Deposit Initiate (Pay-in) Handler
// POST/GET /pay.php, /gopay_pay.php, /api/create-payment, /api/gopay/pay
app.all(["/pay.php", "/gopay_pay.php", "/api/create-payment", "/api/gopay/pay", "/api/gopay/deposit"], requireAuth, async (req: any, res) => {
  try {
    const reqTargetUid = String(req.query.uid || req.body?.uid || "").trim();
    const reqTargetUsername = String(req.query.username || req.body?.username || "").trim();
    if ((reqTargetUid || reqTargetUsername) && !isOwnedByAuth(req.auth, reqTargetUid, reqTargetUsername)) {
      return res.status(403).json({ success: false, respCode: "FAIL", tradeMsg: "Forbidden" });
    }
    const rawUid = req.auth.isAdmin && reqTargetUid ? reqTargetUid : req.auth.uid;
    const rawAmountInput = req.query.amount ?? req.body?.amount ?? req.query.trade_amount ?? req.body?.trade_amount;
    const rawMethod = String(req.query.method || req.body?.method || req.query.goods_name || req.body?.goods_name || "bkash").trim().toLowerCase();
    const explicitPayType = String(req.query.pay_type || req.body?.pay_type || "").trim();
    const isNagad = explicitPayType === "2201" ? true : (explicitPayType === "2202" ? false : rawMethod.includes("nagad"));
    const pay_type = isNagad ? "2201" : "2202";
    const goods_name = isNagad ? "NAGAD" : "BKASH";
    const formattedPayType = isNagad ? "Nagad" : "Bkash";

    const minAmount = 10000;
    const maxAmount = 500000;
    const parsedAmount = rawAmountInput !== undefined && rawAmountInput !== null && String(rawAmountInput).trim() !== ""
      ? parseFloat(String(rawAmountInput))
      : minAmount;
    const amount = Number.isFinite(parsedAmount) ? Math.round(parsedAmount) : 0;

    if (amount < minAmount || amount > maxAmount) {
      const noticeText = amount > maxAmount
        ? `সর্বোচ্চ ডিপোজিট ৳${maxAmount.toLocaleString()} টাকা। অনুগ্রহ করে সঠিক এমাউন্ট দিয়ে চেষ্টা করুন।`
        : "গেটওয়ে পে-তে সর্বনিম্ন ডিপোজিট ১০,০০০ টাকা। অনুগ্রহ করে ১০,০০০ টাকা বা তার বেশি অ্যামাউন্ট দিয়ে চেষ্টা করুন।";
      if (req.xhr || req.headers.accept?.includes("application/json") || req.path.includes("/api/")) {
        return res.status(400).json({
          success: false,
          respCode: "FAIL",
          tradeMsg: noticeText
        });
      }
      return res.send(renderLimitNoticeHtml(noticeText));
    }

    const customOrderNo = String(req.query.order_no || req.body?.order_no || req.query.mch_order_no || req.body?.mch_order_no || "").trim();
    const order_no = generateCleanOrderId(customOrderNo);
    let username = String(req.query.username || req.body?.username || "").trim();
    let phone = String(req.query.phone || req.body?.phone || "").trim();

    const adminApp = getFirebaseAdmin();
    if (adminApp && rawUid && (!username || !phone)) {
      try {
        const uSnap = await adminApp.firestore().collection("users").doc(rawUid).get().catch(() => null);
        if (uSnap && uSnap.exists) {
          const uData = uSnap.data() || {};
          if (!username) username = uData.username || uData.name || rawUid;
          if (!phone) phone = uData.phone || uData.phoneNumber || "";
        }
      } catch (e) {}
    }

    const rawHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
    const rawHostName = rawHost.split(":")[0].toLowerCase();
    const isTrustedHost = (h: string) => {
      const host = String(h || "").toLowerCase();
      return host === "sn777.site" || host === "www.sn777.site" || host.endsWith(".run.app");
    };
    const isTrustedOriginUrl = (u: string) => {
      try {
        const parsed = new URL(u);
        if (parsed.protocol !== "https:") return false;
        const h = parsed.hostname.toLowerCase();
        return isTrustedHost(h) || (Boolean(rawHostName) && h === rawHostName && !/^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h));
      } catch {
        return false;
      }
    };
    const rawOrigin = String(req.headers.origin || req.headers.referer || "").trim();
    const isAiStudioPreview = rawHost.includes("ais-dev-") || rawHost.includes("ais-pre-") || rawOrigin.includes("ais-dev-") || rawOrigin.includes("ais-pre-");
    let previewOrigin = "";
    if (isAiStudioPreview) {
      if ((rawHost.includes("ais-dev-") || rawHost.includes("ais-pre-")) && isTrustedHost(rawHostName)) {
        previewOrigin = `https://${rawHost}`;
      } else if (isTrustedOriginUrl(rawOrigin)) {
        try { previewOrigin = new URL(rawOrigin).origin; } catch (e) {}
      }
    }

    const primaryDomainOrigin = "https://sn777.site";
    const resolvedPageOrigin = previewOrigin || primaryDomainOrigin;
    const envAppOrigin = process.env.APP_URL ? String(process.env.APP_URL).trim().replace(/\/+$/, "") : "";
    const publicNotifyOrigin = envAppOrigin || (rawHost.includes("ais-pre-") && isTrustedHost(rawHostName) ? `https://${rawHost}` : primaryDomainOrigin);
    const defaultNotifyUrl = process.env.GOPAY_NOTIFY_URL || `${publicNotifyOrigin}/gopay_notify.php`;

    const reqNotifyUrl = String(req.query.notify_url || req.body?.notify_url || "").trim();
    const reqPageUrl = String(req.query.page_url || req.body?.page_url || "").trim();
    const notify_url = isTrustedOriginUrl(reqNotifyUrl) ? reqNotifyUrl : defaultNotifyUrl;
    const page_url = isTrustedOriginUrl(reqPageUrl) ? reqPageUrl : `${resolvedPageOrigin}/return?order_no=${encodeURIComponent(order_no)}`;
    const mch_return_msg = String(rawUid).trim().substring(0, 64);
    const order_date = String(req.query.order_date || req.body?.order_date || formatGoPayOrderDate()).trim();

    // Build the GoPay signed payload according to exact documentation:
    // app_id, mch_order_no, trade_amount (int), pay_type, goods_name, notify_url, page_url, mch_return_msg, order_date, sign, sign_type
    const gopayPayload = buildGoPayPayload({
      order_no,
      trade_amount: amount,
      pay_type,
      goods_name,
      notify_url,
      page_url,
      mch_return_msg,
      order_date
    });

    const nowIso = new Date().toISOString();
    let userBalance = getLocalUserBalanceExact(rawUid) ?? 0;
    if (adminApp && rawUid && Date.now() >= firestoreQuotaExceededUntil) {
      try {
        const uDoc = await adminApp.firestore().collection("users").doc(rawUid).get().catch(() => null);
        if (uDoc && uDoc.exists) {
          const fsBal = parseBalNum(uDoc.data()?.balance ?? uDoc.data()?.wallet);
          if (fsBal !== null && fsBal > userBalance) userBalance = fsBal;
        }
      } catch (e) {}
    }
    const orderCacheEntry = {
      uid: rawUid,
      username: username || rawUid,
      phone: phone || "",
      amount,
      ...(userBalance > 0 ? { preBalance: userBalance } : {}),
      time: Date.now()
    };
    paymentOrdersCache.set(order_no, orderCacheEntry);

    const pendingTx: any = {
      id: order_no,
      order_no: order_no,
      orderId: order_no,
      mch_order_no: order_no,
      uid: rawUid,
      username: username || rawUid,
      userBalance: userBalance,
      balance: userBalance,
      ...(userBalance > 0 ? { preBalance: userBalance } : {}),
      phone: phone || "",
      type: "deposit",
      amount: amount,
      method: goods_name.toLowerCase(),
      payType: formattedPayType,
      pay_type: pay_type,
      goods_name: goods_name,
      status: "pending",
      gateway: "gopay",
      domain: previewOrigin ? rawHost : "sn777.site",
      notify_url,
      page_url,
      order_date,
      timestamp: nowIso,
      createdAt: nowIso,
      submittedAt: nowIso,
      date: new Date().toLocaleString("en-US", { timeZone: "Asia/Dhaka", month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true }),
      description: `GoPay ${formattedPayType} Deposit`,
      notifyAdmin: true,
      manual_approval_allowed: true,
      displayAmount: amount,
      finalAmount: amount,
      user_id: rawUid,
      sign: gopayPayload.sign,
      server_timestamp: Date.now()
    };

    saveLocalTransaction(pendingTx);
    if (adminApp) {
      const db = adminApp.firestore();
      const dbCustom = getCustomFirestoreDb();
      await Promise.race([
        Promise.allSettled([
          db.collection("deposits").doc(order_no).set(pendingTx, { merge: true }),
          db.collection("transactions").doc(order_no).set(pendingTx, { merge: true }),
          dbCustom ? dbCustom.collection("deposits").doc(order_no).set(pendingTx, { merge: true }) : Promise.resolve(),
          dbCustom ? dbCustom.collection("transactions").doc(order_no).set(pendingTx, { merge: true }) : Promise.resolve(),
          firestoreRestPatch("deposits", order_no, pendingTx, DEFAULT_FS_DB_ID),
          CUSTOM_FS_DB_ID !== DEFAULT_FS_DB_ID ? firestoreRestPatch("deposits", order_no, pendingTx, CUSTOM_FS_DB_ID) : Promise.resolve(false)
        ]),
        new Promise((resolve) => setTimeout(resolve, 1200))
      ]).catch(e => console.error("Firestore save error:", e));

      console.log(`[GoPay Deposit Sync] Order ${order_no} synced to Firestore.`);
    }

    console.log(`[GoPay Pay-in Initiate] POST ${GOPAY_API_URL} order ${order_no}, amount ${amount}, pay_type=${pay_type}, goods_name=${goods_name}`);

    // Dispatch request to GoPay capture endpoint
    const gatewayResult = await sendGoPayCaptureRequest(gopayPayload);
    const fallbackUrl = `/cashier.php?order_no=${encodeURIComponent(order_no)}&amount=${encodeURIComponent(amount)}&method=${encodeURIComponent(rawMethod)}&uid=${encodeURIComponent(rawUid)}`;

    if (gatewayResult.success && gatewayResult.payUrl) {
      // Persist gateway-assigned identifiers (orderNo / mchOrderNo / tradeNo) so webhook callbacks always map back to order_no
      const gatewayRefs: Record<string, any> = {
        ...(gatewayResult.tradeNo ? { tradeNo: gatewayResult.tradeNo } : {}),
        ...(gatewayResult.gatewayOrderNo ? { gopayOrderNo: gatewayResult.gatewayOrderNo } : {}),
        ...(gatewayResult.gatewayMchOrderNo ? { gopayMchOrderNo: gatewayResult.gatewayMchOrderNo } : {}),
        payUrl: gatewayResult.payUrl
      };
      if (Object.keys(gatewayRefs).length > 0) {
        saveLocalTransaction({ ...pendingTx, ...gatewayRefs });
        if (gatewayResult.gatewayMchOrderNo) paymentOrdersCache.set(gatewayResult.gatewayMchOrderNo, orderCacheEntry);
        if (gatewayResult.gatewayOrderNo) paymentOrdersCache.set(gatewayResult.gatewayOrderNo, orderCacheEntry);
        if (gatewayResult.tradeNo) paymentOrdersCache.set(gatewayResult.tradeNo, orderCacheEntry);
        if (adminApp) {
          const db = adminApp.firestore();
          const dbCustom = getCustomFirestoreDb();
          Promise.allSettled([
            db.collection("deposits").doc(order_no).set(gatewayRefs, { merge: true }),
            db.collection("transactions").doc(order_no).set(gatewayRefs, { merge: true }),
            dbCustom ? dbCustom.collection("deposits").doc(order_no).set(gatewayRefs, { merge: true }) : Promise.resolve(),
            dbCustom ? dbCustom.collection("transactions").doc(order_no).set(gatewayRefs, { merge: true }) : Promise.resolve()
          ]).catch(() => {});
        }
      }

      if (req.xhr || req.headers.accept?.includes("application/json") || req.path.includes("/api/")) {
        return res.json({
          respCode: "SUCCESS",
          success: true,
          tradeMsg: gatewayResult.tradeMsg || "request success",
          payUrl: gatewayResult.payUrl,
          pay_url: gatewayResult.payUrl,
          payInfo: gatewayResult.payUrl,
          tradeNo: gatewayResult.tradeNo || "",
          gatewayOrderNo: gatewayResult.gatewayOrderNo || "",
          gatewayMchOrderNo: gatewayResult.gatewayMchOrderNo || "",
          order_no: order_no,
          mch_order_no: order_no,
          signType: gatewayResult.signType || "MD5",
          sign: gatewayResult.sign || gopayPayload.sign
        });
      }
      let safePayUrl = "";
      try {
        const parsedPay = new URL(String(gatewayResult.payUrl));
        if (parsedPay.protocol === "https:" && (parsedPay.hostname === "go-pay.cyou" || parsedPay.hostname.endsWith(".go-pay.cyou"))) {
          safePayUrl = parsedPay.toString();
        }
      } catch (e) {}
      if (!safePayUrl) {
        return res.status(400).json({ respCode: "FAIL", success: false, tradeMsg: "Invalid gateway checkout URL", order_no });
      }
      return res.redirect(safePayUrl);
    } else {
      // Gateway limit error (e.g. ORDER_AMT_SINGLE_PEN_LIMIT:400-50001) or origin unreachable
      // Smoothly redirect API and browser requests to Cashier so 200/300 Tk deposits complete without error
      console.warn(`[GoPay Pay-in Notice] Gateway returned http ${gatewayResult.httpStatus}, msg: ${gatewayResult.tradeMsg}.`);

      if (req.xhr || req.headers.accept?.includes("application/json") || req.path.includes("/api/")) {
        return res.status(400).json({
          respCode: "FAIL",
          success: false,
          tradeMsg: gatewayResult.tradeMsg || "Signature verification failed",
          order_no: order_no,
          mch_order_no: order_no
        });
      }

      // If browser navigation, smoothly redirect to Cashier so user can complete payment
      return res.send(renderCashierHtml(order_no, amount, rawMethod, rawUid));
    }
  } catch (err: any) {
    console.error("[GoPay Pay-in Exception]:", err);
    const order_no = String(req.query?.order_no || req.body?.order_no || ("ORD" + Date.now()));
    const amount = parseFloat(String(req.query?.amount || req.body?.amount || 500)) || 500;
    const method = String(req.query?.method || req.body?.method || "bkash");
    const uid = String(req.auth?.uid || "user");

    if (req.xhr || req.headers.accept?.includes("application/json") || req.path.includes("/api/")) {
      return res.status(400).json({
        respCode: "FAIL",
        success: false,
        tradeMsg: err?.message || "Connection Failed",
        order_no
      });
    }
    return res.send(renderCashierHtml(order_no, amount, method, uid));
  }
});

// Helper for rendering Ultra-Modern Deposit Limit / Notice Modal HTML
function renderLimitNoticeHtml(customMsg?: string): string {
  const msg = customMsg || "পেমেন্ট গেটওয়ের লিমিটের সমস্যার কারণে এই মুহূর্তে ছোট এমাউন্ট ডিপোজিট প্রসেস করা যাচ্ছে না। সফল ডিপোজিটের জন্য অনুগ্রহ করে বড় অংকের অ্যামাউন্ট চেষ্টা করুন অথবা কিছুক্ষণ অপেক্ষা করে আবার ট্রাই করুন। ধন্যবাদ সহযোগিতার জন্য!";
  return `<!DOCTYPE html>
<html lang="bn">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>পেমেন্ট আপডেট নোটিশ - SN777</title>
  <style>
    * { box-sizing: border-box; }
    body {
      background-color: #030712;
      background-image: radial-gradient(circle at 50% 30%, #1e293b 0%, #030712 75%);
      color: #f8fafc;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      margin: 0;
      padding: 16px;
    }
    .modal-card {
      background: linear-gradient(165deg, #131b2e 0%, #0d1322 60%, #080c17 100%);
      border: 1.5px solid rgba(245, 158, 11, 0.4);
      border-radius: 28px;
      padding: 32px 24px;
      max-width: 400px;
      width: 100%;
      box-shadow: 0 25px 60px -15px rgba(0, 0, 0, 0.8), 0 0 35px rgba(245, 158, 11, 0.2);
      text-align: center;
      position: relative;
      animation: popIn 0.3s cubic-bezier(0.16, 1, 0.3, 1);
    }
    @keyframes popIn {
      from { opacity: 0; transform: scale(0.92) translateY(12px); }
      to { opacity: 1; transform: scale(1) translateY(0); }
    }
    .icon-wrapper {
      width: 72px;
      height: 72px;
      border-radius: 50%;
      background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%);
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto 20px auto;
      box-shadow: 0 0 30px rgba(245, 158, 11, 0.5);
      font-size: 34px;
    }
    .title {
      font-size: 20px;
      font-weight: 900;
      color: #fbbf24;
      margin: 0 0 14px 0;
      letter-spacing: -0.3px;
      text-transform: uppercase;
    }
    .msg-box {
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 20px;
      padding: 18px 16px;
      margin-bottom: 24px;
    }
    .msg-text {
      font-size: 13.5px;
      color: #e2e8f0;
      font-weight: 600;
      margin: 0;
      line-height: 1.65;
      letter-spacing: 0.1px;
    }
    .btn-action {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      background: linear-gradient(135deg, #00559b 0%, #0077d9 100%);
      color: #ffffff;
      border: none;
      border-radius: 18px;
      padding: 15px 20px;
      font-size: 14px;
      font-weight: 900;
      width: 100%;
      cursor: pointer;
      text-decoration: none;
      box-shadow: 0 6px 20px rgba(0, 85, 155, 0.4);
      text-transform: uppercase;
      letter-spacing: 0.5px;
      transition: transform 0.15s ease;
    }
    .btn-action:active {
      transform: scale(0.97);
    }
  </style>
</head>
<body>
  <div class="modal-card">
    <div class="icon-wrapper">⚠️</div>
    <div class="title">পেমেন্ট আপডেট নোটিশ</div>
    <div class="msg-box">
      <p class="msg-text">${escapeHtml(msg)}</p>
    </div>
    <a href="javascript:history.back()" class="btn-action">← ঠিক আছে (ফিরে যান)</a>
  </div>
</body>
</html>`;
}

// Helper for rendering Native Cashier HTML
function renderCashierHtml(order_no: string, amount: number, method: string, uid: string, walletNum?: string): string {
  const SHOW_AUTOPAY_NUMBER = true;
  const mLower = String(method).toLowerCase();
  const isNagad = mLower.includes("nagad");
  const isRocket = mLower.includes("rocket");
  const BKASH_NUMBERS = ["01891931966", "01996306610"];
  const NAGAD_NUMBERS = ["01996306610", "01991425601"];
  walletNum = walletNum || (isNagad ? NAGAD_NUMBERS[Math.floor(Math.random() * NAGAD_NUMBERS.length)] : isRocket ? "01891931966" : BKASH_NUMBERS[Math.floor(Math.random() * BKASH_NUMBERS.length)]);
  const brandName = isNagad ? "নগদ (Nagad)" : isRocket ? "রকেট (Rocket)" : "বিকাশ (bKash)";
  const brandGradient = isNagad
    ? "linear-gradient(135deg, #eb1c24 0%, #c8141b 100%)"
    : isRocket
      ? "linear-gradient(135deg, #8c1569 0%, #6d0f51 100%)"
      : "linear-gradient(135deg, #d81b60 0%, #9d174d 100%)";
  const btnStyle = isNagad
    ? "background: linear-gradient(135deg, #eb1c24 0%, #c8141b 100%); box-shadow: 0 10px 22px -6px rgba(235, 28, 36, 0.42);"
    : isRocket
      ? "background: linear-gradient(135deg, #8c1569 0%, #6d0f51 100%); box-shadow: 0 10px 22px -6px rgba(140, 21, 105, 0.42);"
      : "background: linear-gradient(135deg, #d81b60 0%, #9d174d 100%); box-shadow: 0 10px 22px -6px rgba(194, 24, 91, 0.42);";

  const safeOrderNo = escapeHtml(order_no);
  const safeMethod = escapeHtml(method);
  const safeUid = escapeHtml(uid);
  const safeWallet = escapeHtml(walletNum);
  const cashierToken = escapeHtml(signCashierToken(order_no, amount, method, uid));

  return `<!DOCTYPE html>
<html lang="bn">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>Sn777 ${brandName} Cashier</title>
  <style>
    * { box-sizing: border-box; }
    body { background-color: #eef2f6; margin: 0; padding: 12px 10px 48px; font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; flex-direction: column; align-items: center; justify-content: flex-start; min-height: 100vh; min-height: 100dvh; color: #0f172a; }
    .card { width: 100%; max-width: 430px; flex-shrink: 0; background: #ffffff; border-radius: 20px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 20px 45px -16px rgba(15, 23, 42, 0.14); height: fit-content; }
    @media (min-width: 768px) {
      body { background: radial-gradient(circle at top, #102042 0%, #080f24 68%); justify-content: center; padding: 36px 24px; }
      .card { max-width: 460px; border-radius: 24px; box-shadow: 0 28px 64px -18px rgba(0, 0, 0, 0.48); }
    }
    @media (max-width: 360px) {
      .topbar-title { font-size: 19px; }
      .num-val { font-size: 15.5px; }
    }
    .topbar { background: linear-gradient(135deg, #005b41 0%, #007a57 100%); color: #fff; padding: 15px 18px; display: flex; justify-content: space-between; align-items: center; gap: 10px; }
    .topbar-title { font-size: 22px; font-weight: 800; line-height: 1.1; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; }
    .topbar-sub { font-size: 11.5px; opacity: 0.92; margin-top: 3px; font-weight: 500; }
    .topbar-badge { background: rgba(255, 255, 255, 0.95); color: #005b41; font-size: 11px; font-weight: 800; padding: 4px 10px; border-radius: 8px; letter-spacing: 0.02em; }
    .alert-box { background: #fff1f2; border: 1px solid #fecdd3; border-radius: 12px; margin: 12px 16px 10px; padding: 10px 12px; text-align: center; color: #be123c; font-weight: 700; font-size: 12.5px; line-height: 1.45; }
    .brand-banner { padding: 12px 18px; color: #ffffff; display: flex; align-items: center; justify-content: space-between; font-weight: 800; font-size: 16.5px; background: ${brandGradient}; }
    .brand-meta { font-size: 11.5px; font-weight: 600; opacity: 0.92; }
    .section { padding: 10px 16px; }
    .label { font-weight: 800; font-size: 13px; color: #0f172a; margin-bottom: 8px; display: block; }
    .num-box { background: #f8fafc; border: 1.5px solid #cbd5e1; border-radius: 14px; padding: 10px 12px 10px 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px; box-shadow: inset 0 1px 2px rgba(15, 23, 42, 0.04); }
    .num-val { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 18px; font-weight: 800; color: #0f172a; letter-spacing: 0.6px; user-select: all; }
    .copy-btn { background: #065f46; color: #ffffff; border: none; min-height: 38px; padding: 6px 12px; border-radius: 10px; font-weight: 700; font-size: 12.5px; cursor: pointer; flex-shrink: 0; transition: transform 160ms ease, background 160ms ease; box-shadow: 0 2px 6px rgba(6, 95, 70, 0.24); }
    .copy-btn:active { transform: scale(0.97); }
    .input-field { width: 100%; height: 48px; border: 1.5px solid #cbd5e1; border-radius: 12px; padding: 0 14px; font-size: 15px; font-weight: 700; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 0.6px; text-transform: uppercase; outline: none; margin-top: 2px; transition: border-color 160ms ease, box-shadow 160ms ease; color: #0f172a; }
    .input-field:focus { border-color: #00559b; box-shadow: 0 0 0 3px rgba(0, 85, 155, 0.12); }
    .input-field::placeholder { color: #94a3b8; font-weight: 500; text-transform: none; font-family: ui-sans-serif, system-ui, sans-serif; letter-spacing: 0; }
    .submit-btn { width: 100%; height: 48px; border-radius: 14px; font-size: 15.5px; font-weight: 800; border: none; color: white; cursor: pointer; margin-top: 14px; transition: transform 160ms ease; ${btnStyle} }
    .submit-btn:active { transform: scale(0.985); }
    .back-link { text-align: center; padding: 6px 0 18px; }
    .back-link a { color: #64748b; font-weight: 700; font-size: 12.5px; text-decoration: none; padding: 6px 12px; border-radius: 8px; display: inline-block; }
    .back-link a:hover { background: #f1f5f9; color: #334155; }
  </style>
</head>
<body>
  <div class="card">
    <div class="topbar">
      <div>
        <div class="topbar-title">৳ ${amount.toFixed(2)}</div>
        <div class="topbar-sub">অর্ডার আইডি: ${safeOrderNo}</div>
      </div>
      <div style="text-align:right">
        <span class="topbar-badge">সিকিউর ক্যাশিয়ার</span>
      </div>
    </div>

    <div class="brand-banner">
      <div>${brandName}</div>
      <div class="brand-meta">ইনস্ট্যান্ট প্রসেসিং</div>
    </div>

    ${SHOW_AUTOPAY_NUMBER && walletNum ? `
    <div class="alert-box">
      আপনার ${brandName} অ্যাপ বা ডায়াল কোড দিয়ে নিচের নাম্বারে <strong>৳${amount}</strong> টাকা সেন্ড মানি করে TrxID সাবমিট করুন।
    </div>

    <div class="section">
      <span class="label">১. রিসিভিং ওয়ালেট নাম্বার · Personal</span>
      <div class="num-box">
        <span id="walletNum" class="num-val">${safeWallet}</span>
        <button type="button" id="copyWalletBtn" class="copy-btn" onclick="copyWallet()">কপি করুন</button>
      </div>
    </div>

    <form action="/api/submit-deposit-trx" method="POST" class="section">
      <input type="hidden" name="order_no" value="${safeOrderNo}">
      <input type="hidden" name="amount" value="${amount}">
      <input type="hidden" name="method" value="${safeMethod}">
      <input type="hidden" name="uid" value="${safeUid}">
      <input type="hidden" name="cashier_token" value="${cashierToken}">

      <span class="label">২. টাকা পাঠানোর পর প্রাপ্ত TrxID লিখুন</span>
      <input type="text" name="trx_id" required placeholder="উদাহরণ: 8N7A6D5E" class="input-field" autocomplete="off" dir="ltr">

      <button type="submit" class="submit-btn">
        কনফার্ম ডিপোজিট ৳ ${amount}
      </button>
    </form>
    ` : `
    <div class="section" style="padding:20px 16px;">
      <div style="background:#f8fafc;border:1.5px solid #e2e8f0;border-radius:14px;padding:18px 16px;text-align:center;">
        <div style="font-size:15px;font-weight:800;color:#0f172a;margin-bottom:6px;">লিমিট শেষ হয়ে গিয়েছে</div>
        <div style="font-size:13px;font-weight:600;color:#475569;line-height:1.55;">অটো পে-এর লিমিট শেষ হয়ে গিয়েছে। অনুগ্রহ করে একটু অপেক্ষা করুন অথবা ফিরে গিয়ে গেটওয়ে পে (Gateway Pay) ব্যবহার করুন।</div>
      </div>
    </div>
    `}

    <div class="back-link">
      <a href="/">← মূল পাতায় ফিরে যান</a>
    </div>
  </div>

  <script>
    function copyWallet() {
      var num = document.getElementById("walletNum").innerText;
      var btn = document.getElementById("copyWalletBtn");
      var markCopied = function() {
        if (!btn) return;
        btn.innerText = "✓ কপি হয়েছে";
        setTimeout(function() { btn.innerText = "কপি করুন"; }, 2000);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(num).then(markCopied).catch(markCopied);
      } else {
        try {
          var ta = document.createElement("textarea");
          ta.value = num;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          document.body.removeChild(ta);
        } catch (e) {}
        markCopied();
      }
    }
    ${!isRocket ? `(function() {
      var list = ${isNagad ? '["01996306610", "01991425601"]' : '["01891931966", "01996306610"]'};
      var storageKey = ${isNagad ? '"sn777_last_wallet_nagad"' : '"sn777_last_wallet_bkash"'};
      var el = document.getElementById("walletNum");
      if (!el) return;
      try {
        var last = localStorage.getItem(storageKey) || "";
        var pool = list.filter(function(n) { return n !== last; });
        var next = pool.length ? pool[Math.floor(Math.random() * pool.length)] : list[0];
        el.innerText = next;
        localStorage.setItem(storageKey, next);
      } catch (e) {}
    })();` : ""}
  </script>
</body>
</html>`;
}

// Cashier Route
app.all(["/cashier.php", "/cashier"], requireAuth, (req: any, res) => {
  const reqUid = String(req.query.uid || req.body?.uid || "").trim();
  if (reqUid && !isOwnedByAuth(req.auth, reqUid)) {
    return res.status(403).send("Forbidden");
  }
  const uid = req.auth.isAdmin && reqUid ? reqUid : req.auth.uid;
  const order_no = String(req.query.order_no || req.body?.order_no || ("ORD" + Date.now())).trim();
  const parsedAmount = parseFloat(String(req.query.amount || req.body?.amount || 500));
  const amount = Number.isFinite(parsedAmount) && parsedAmount >= 10 && parsedAmount <= 1000000 ? parsedAmount : 500;
  const method = String(req.query.method || req.body?.method || "bkash").trim();

  return res.send(renderCashierHtml(order_no, amount, method, uid));
});

// Submit TrxID handler
app.post("/api/submit-deposit-trx", async (req, res) => {
  try {
    const order_no = String(req.body?.order_no || "").trim();
    const parsedAmount = parseFloat(String(req.body?.amount || 0));
    const method = String(req.body?.method || "bkash").trim();
    const uid = String(req.body?.uid || "").trim();
    const trx_id = String(req.body?.trx_id || "").trim().toUpperCase();
    const cashierToken = String(req.body?.cashier_token || "").trim();

    if (!order_no || !/^[A-Za-z0-9_-]{4,64}$/.test(order_no)) {
      return res.status(400).json({ success: false, error: "Invalid order_no" });
    }
    if (!uid || isGenericUid(uid)) {
      return res.status(401).json({ success: false, error: "Authentication required" });
    }
    if (!/^[A-Z0-9_-]{8,40}$/.test(trx_id) || /^(.)\1+$/.test(trx_id)) {
      return res.status(400).json({ success: false, error: "Invalid TrxID format" });
    }

    const tokenValid = verifyCashierToken(cashierToken, order_no, uid);
    if (!tokenValid) {
      const fbAuth = await verifyFirebaseToken(req, false);
      const isAdmin = fbAuth ? await isAdminIdentity(fbAuth) : false;
      if (!fbAuth || !isOwnedByAuth({ ...fbAuth, isAdmin }, uid)) {
        return res.status(401).json({ success: false, error: "Invalid or expired cashier session" });
      }
    }

    const localList = getLocalTransactions();
    const dupTrx = localList.some((x: any) =>
      x.id !== order_no && x.order_no !== order_no &&
      (String(x.transactionId || "").toUpperCase() === trx_id || String(x.trx_id || "").toUpperCase() === trx_id || String(x.tradeNo || "").toUpperCase() === trx_id) &&
      (x.status === "approved" || x.credited === true)
    );
    if (dupTrx) {
      return res.status(400).json({ success: false, error: "এই ট্রানজ্যাকশন আইডিটি ইতিমধ্যে ব্যবহৃত হয়েছে।" });
    }

    const existingOrder = localList.find((x: any) => x.id === order_no || x.order_no === order_no);
    const amount = existingOrder && Number(existingOrder.amount) > 0
      ? Number(existingOrder.amount)
      : (Number.isFinite(parsedAmount) && parsedAmount >= 10 && parsedAmount <= 1000000 ? parsedAmount : 0);
    if (amount <= 0) {
      return res.status(400).json({ success: false, error: "Invalid deposit amount" });
    }

    console.log(`[Deposit Trx Submit] Order: ${order_no}, TrxID: ${trx_id}, Amount: ${amount}, Method: ${method}, UID: ${uid}`);

    const nowIso = new Date().toISOString();
    const updatedTx = {
      ...(existingOrder || {}),
      id: order_no,
      order_no,
      uid,
      type: "deposit",
      amount,
      method,
      trx_id,
      transactionId: trx_id,
      tradeNo: trx_id,
      status: "pending_verification",
      gateway: "manual",
      timestamp: existingOrder?.timestamp || nowIso,
      updatedAt: nowIso,
      description: `Deposit ${amount} BDT via ${method.toUpperCase()} (TrxID: ${trx_id})`
    };

    saveLocalTransaction(updatedTx);

    const adminApp = getFirebaseAdmin();
    if (adminApp) {
      const db = adminApp.firestore();
      db.collection("deposits").doc(order_no).set(updatedTx, { merge: true }).catch(() => {});
      db.collection("transactions").doc(order_no).set(updatedTx, { merge: true }).catch(() => {});
    }

    if (req.xhr || req.headers.accept?.includes("application/json")) {
      return res.json({ success: true, message: "TrxID submitted successfully", order_no, trx_id });
    }

    return res.redirect(`/?m=1&order_no=${encodeURIComponent(order_no)}&trx=${encodeURIComponent(trx_id)}`);
  } catch (err: any) {
    console.error("[Submit Trx Error]:", err);
    if (req.xhr || req.headers.accept?.includes("application/json")) {
      return res.status(500).json({ success: false, error: "Failed to submit TrxID" });
    }
    return res.redirect(`/?m=1`);
  }
});

// Helper to extract callback data from any body or query encoding
function extractCallbackData(req: any): Record<string, any> {
  let rawData: Record<string, any> = {};
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body) && Object.keys(req.body).length > 0) {
    rawData = { ...req.body };
  } else if (typeof req.body === "string" && req.body.trim()) {
    const trimmed = req.body.trim();
    if (trimmed.startsWith("{")) {
      try { rawData = JSON.parse(trimmed); } catch (e) {}
    } else {
      try {
        const usp = new URLSearchParams(trimmed);
        for (const [k, v] of usp.entries()) {
          rawData[k] = v;
        }
      } catch (e) {}
    }
  }
  if (Object.keys(rawData).length === 0 && req.query && Object.keys(req.query).length > 0) {
    rawData = { ...req.query };
  }
  return rawData;
}

// GoPay Webhook Callback (Pay-in)
app.all(["/gopay_notify.php", "/callback.php", "/notify.php", "/api/gopay-notify", "/api/gopay/notify"], async (req, res) => {
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  try {
    if (!GOPAY_SECRET_KEY) {
      return res.status(200).send("fail");
    }
    const rawData = extractCallbackData(req);
    if (!rawData || Object.keys(rawData).length === 0) {
      return res.status(200).send("fail");
    }

    if (rawData.mchId && GOPAY_APP_ID && String(rawData.mchId).trim() !== GOPAY_APP_ID) {
      return res.status(200).send("fail");
    }

    // Signature verification per GoPay spec
    const receivedSign = String(rawData.sign || "").toLowerCase().trim();
    
    // Omit sign, sign_type, and signType from params for signature verification
    const signParams = { ...rawData };
    delete signParams.sign;
    delete signParams.signType;
    delete signParams.sign_type;
    delete signParams.signtype;
    
    const calculatedSign = generateGoPaySign(signParams, GOPAY_SECRET_KEY);

    const tradeResult = String(rawData.tradeResult ?? rawData.trade_result ?? "").trim();
    const isSuccess = tradeResult === "1";

    const order_no = String(rawData.mchOrderNo || rawData.mch_order_no || "").trim();
    const amount = parseFloat(String(rawData.amount ?? rawData.oriAmount ?? rawData.tradeAmount ?? rawData.trade_amount ?? 0)) || 0;

    const signMatches = Boolean(
      receivedSign &&
      calculatedSign.length === receivedSign.length &&
      crypto.timingSafeEqual(Buffer.from(calculatedSign, "utf8"), Buffer.from(receivedSign, "utf8"))
    );

    console.log(`[Gateway Webhook] Callback: mchId=${rawData.mchId || ""}, order=${order_no}, amount=${amount}, success=${isSuccess}, signMatch=${signMatches}`);

    if (!signMatches) {
      console.warn(`[Gateway Webhook] Signature mismatch for order ${order_no}`);
      return res.status(200).send("fail");
    }

    if (isSuccess && order_no) {
      const existingOrder = getLocalTransactions().find((t: any) =>
        t.id === order_no || t.order_no === order_no || t.gopayMchOrderNo === order_no || t.gopayOrderNo === order_no
      );
      if (existingOrder && Number(existingOrder.amount) > 0 && amount + 0.01 < Number(existingOrder.amount) * 0.99) {
        console.warn(`[Gateway Webhook] Amount mismatch for order ${order_no}: callback=${amount}, expected=${existingOrder.amount}`);
        return res.status(200).send("fail");
      }
      try {
        const uid = String(rawData.mch_return_msg || rawData.mchReturnMsg || rawData.merRetMsg || rawData.uid || "").trim();
        await approveAndCreditDeposit(order_no, amount, uid, String(rawData.tradeNo || rawData.trade_no || rawData.orderNo || ""), rawData);
        console.log(`[Gateway Webhook] Approved order ${order_no}`);
      } catch (bgErr) {
        console.error("[Gateway Webhook Process Error]:", bgErr);
      }
      return res.status(200).send("success");
    }

    return res.status(200).send("fail");
  } catch (err: any) {
    console.error("[Gateway Webhook Error]:", err);
    return res.status(200).send("fail");
  }
});


// Endpoint to check GoPay Merchant Available Balance
app.all(["/api/gopay/balance", "/balance_query.php"], requireAdmin, async (req, res) => {
  try {
    const timestamp = formatGoPayOrderDate();
    const balanceParams: Record<string, any> = {
      app_id: GOPAY_APP_ID,
      timestamp: timestamp,
      sign_type: "MD5"
    };

    const gopaySign = generateGoPaySign(balanceParams, GOPAY_SECRET_KEY);

    const searchParams = new URLSearchParams();
    Object.keys(balanceParams).sort().forEach(key => {
      if (key !== "sign" && key !== "sign_type") {
        searchParams.append(key, String(balanceParams[key]));
      }
    });
    searchParams.append("sign", gopaySign);
    searchParams.append("sign_type", "MD5");

    const response = await fetch(GOPAY_BALANCE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: searchParams.toString(),
      signal: AbortSignal.timeout(10000)
    });

    const data: any = await response.json().catch(() => null);
    if (data && data.respCode === "SUCCESS") {
      return res.json({
        respCode: "SUCCESS",
        success: true,
        balance: data.balance,
        currency: data.currency || "BDT",
        message: `Available Balance: ${data.balance} ${data.currency || 'BDT'}`
      });
    }

    return res.status(400).json({
      respCode: data?.respCode || "FAIL",
      success: false,
      tradeMsg: data?.tradeMsg || "Query failed"
    });
  } catch (err: any) {
    return res.status(500).json({
      respCode: "FAIL",
      success: false,
      tradeMsg: err.message || "Connection Failed"
    });
  }
});

// Endpoint to quickly check user balance & server-credited referral rewards
app.get("/api/user-balance", requireAuth, async (req: any, res) => {
  const rawUserCode = String(req.query.user_code || "").trim();
  const strippedCode = rawUserCode.startsWith("sn_") ? rawUserCode.slice(3) : rawUserCode;
  const reqUid = String(req.query.uid || strippedCode || "").trim();
  const uname = String(req.query.username || "").trim().toLowerCase();
  if ((reqUid || uname) && !isOwnedByAuth(req.auth, reqUid || strippedCode, uname || strippedCode)) {
    return res.status(403).json({ success: false, error: "Forbidden" });
  }
  const uid = req.auth.isAdmin && reqUid ? reqUid : (reqUid || req.auth.uid);
  const wantFresh = req.query.fresh === "1" || req.query.fresh === "true";
  if (!uid) return res.json({ success: true, balance: null, known: false });
  let bal = getLocalUserBalanceExact(uid)
    ?? (uname ? getLocalUserBalanceExact(uname) : null)
    ?? (strippedCode ? getLocalUserBalanceExact(strippedCode) : null);
  const store = getLocalUsersStore();
  let rec = store[uid] || (uname ? store[uname] : null) || (strippedCode ? store[strippedCode] : null) || null;
  let fsActivityMs = 0;
  let fsWasNewer = false;

  if ((wantFresh || (bal === null && !rec)) && !isGenericUid(uid) && Date.now() >= firestoreQuotaExceededUntil) {
    try {
      const fsDoc = await firestoreRestGet("users", uid, DEFAULT_FS_DB_ID);
      if (fsDoc) {
        const fsBal = parseBalNum(fsDoc.balance);
        fsActivityMs = getDocBalanceTs(fsDoc);
        const localTxTs = getDocBalanceTs(rec);
        const fsBeatsLocal = fsBal !== null && (!rec || bal === null || (fsActivityMs > 0 && fsActivityMs > localTxTs) || (localTxTs === 0 && fsActivityMs > 0));
        if (fsBeatsLocal) {
          bal = fsBal;
          const balChangedVsLocal = parseBalNum(rec?.balance) === null || Math.abs(fsBal! - (parseBalNum(rec?.balance) ?? 0)) >= 0.005;
          rec = { ...(rec || {}), ...fsDoc, id: uid, uid, balance: fsBal!.toFixed(2), ...(fsActivityMs > 0 ? { lastNexusTxAt: fsActivityMs, balanceUpdatedAt: new Date(fsActivityMs).toISOString() } : {}) };
          fsWasNewer = fsActivityMs > localTxTs;
          if (balChangedVsLocal || fsWasNewer) {
            saveLocalUserStore(uid, { ...rec, _forceBalance: true });
          }
        }
      }
    } catch {}
  }
  if (bal === null && !rec) return res.json({ success: true, balance: null, known: false });
  const localTxTsFinal = getDocBalanceTs(rec);
  const bdtPerUsd = getBigBangBdtPerUsd();
  const lookupNames = [uid, uname, strippedCode, `sn_${uid}`, `sn_${strippedCode}`].filter(Boolean);
  let activeUsdWallet: any = null;
  for (const k of lookupNames) {
    if (bigbangSandboxWallets.has(k)) {
      activeUsdWallet = bigbangSandboxWallets.get(k);
      break;
    }
  }
  const bbUpdatedMs = activeUsdWallet ? (Date.parse(String(activeUsdWallet.updatedAt || "")) || 0) : 0;
  // CRITICAL: Only trust BigBang sandbox wallet when it is strictly newer than the latest local/Firestore balance mutation!
  const useBbWallet = Boolean(activeUsdWallet && bbUpdatedMs > Math.max(localTxTsFinal, fsActivityMs) + 50);
  const derivedUsdBal = useBbWallet ? Number(activeUsdWallet.usdBalance) : null;
  const bbMatchesSeed = useBbWallet ? Math.abs(Number(activeUsdWallet.usdBalance) - bdtToUsd(activeUsdWallet.lastSeededBdt, bdtPerUsd)) < 0.005 : false;
  const derivedBdtBal = derivedUsdBal !== null
    ? (bbMatchesSeed ? Number(activeUsdWallet.lastSeededBdt) : Math.round((derivedUsdBal * bdtPerUsd) * 100) / 100)
    : null;

  const recBal = parseBalNum(rec?.balance);
  const nexusTxTs = useBbWallet ? bbUpdatedMs : Math.max(localTxTsFinal, fsActivityMs);
  const serverAuthority = Boolean(useBbWallet || fsWasNewer || (Date.now() < firestoreQuotaExceededUntil) || (nexusTxTs && (Date.now() - nexusTxTs < 300000)));
  const resolvedBal = derivedBdtBal !== null
    ? derivedBdtBal
    : ((serverAuthority && recBal !== null)
      ? recBal
      : (bal !== null ? bal : (recBal ?? 0)));
  return res.json({
    success: true,
    balance: resolvedBal.toFixed(2),
    known: true,
    lastNexusTxAt: nexusTxTs,
    balanceUpdatedAt: nexusTxTs > 0 ? new Date(nexusTxTs).toISOString() : "",
    serverAuthority,
    referralEarnings: Number(rec?.referralEarnings || 0),
    totalReferrals: Number(rec?.totalReferrals || 0),
    pendingReferralBonus: Number(rec?.pendingReferralBonus || 0),
    pendingReferralEarnings: Number(rec?.pendingReferralEarnings || 0),
    pendingTotalReferrals: Number(rec?.pendingTotalReferrals || 0)
  });
});

// Confirm that owner's authenticated browser synced server-credited referral bonus to their own Firestore doc
app.post("/api/confirm-referral-credit", requireAuth, (req: any, res) => {
  try {
    const uid = String(req.body?.uid || req.auth.uid || "").trim();
    if (!uid || isGenericUid(uid)) {
      return res.status(400).json({ success: false, error: "Invalid uid" });
    }
    if (!isOwnedByAuth(req.auth, uid)) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }
    const store = getLocalUsersStore();
    const rec = store[uid] || store[uid.toLowerCase()];
    if (!rec) return res.json({ success: true, cleared: false });
    rec.pendingReferralBonus = 0;
    rec.pendingReferralEarnings = 0;
    rec.pendingTotalReferrals = 0;
    store[uid] = rec;
    if (rec.username && rec.username !== "User" && rec.username !== "ব্যবহারকারী") {
      store[String(rec.username).toLowerCase()] = rec;
    }
    try {
      fs.writeFileSync(USERS_STORE_FILE, JSON.stringify(store, null, 2), "utf8");
    } catch (e) {}
    return res.json({ success: true, cleared: true });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message });
  }
});

// --- Game API Routes (cleared & ready for new provider integration) ---
async function ensureNexusCatalogReady(): Promise<NexusCatalog> {
  const cached = getCachedNexusCatalog();
  if (cached && cached.games.length > 0) {
    return cached;
  }
  return { syncedAt: "", providers: [], games: [] };
}

const HOT_EXACT_RANK: Array<[string, string | null, number]> = [
  ["aviator", "SPRIBE", 2000],
  ["super ace", "JILI", 1990],
  ["777 strike", "REDTIGER", 1980],
  ["money coming 2", "JILI", 1970],
  ["wild hop & drop", "PRAGMATIC", 1960],
  ["chicken road", "INOUT", 1950],
  ["gravity sic bo", "ICONIC21", 1945],
  ["fortune gems", "JILI", 1942],
  ["wild west duels", "PRAGMATIC", 1941],
  ["wanted dead or a wild", "HACKSAW", 1940],
  ["pilot chicken", "SPRIBE", 1935],
  ["gates of olympus", "PRAGMATIC", 1830],
  ["sweet bonanza", "PRAGMATIC", 1820],
  ["gates of olympus 1000", "PRAGMATIC", 1810],
  ["sweet bonanza 1000", "PRAGMATIC", 1800],
  ["chicken road bonus", "INOUT", 1795],
  ["sugar rush 1000", "PRAGMATIC", 1790],
  ["jet x", "SMARTSOFT", 1785],
  ["aviamasters", "BGAMING", 1782],
  ["fortune gems 3", "JILI", 1775],
  ["fortune gems 2", "JILI", 1770],
  ["super ace deluxe", "JILI", 1765],
  ["mega ace", "JILI", 1760],
  ["boxing king", "JILI", 1755],
  ["charge buffalo", "JILI", 1750],
  ["golden empire", "JILI", 1745],
  ["wild ace", "JILI", 1740],
  ["fortune tiger", "PGSOFT", 1735],
  ["mahjong ways 2", "PGSOFT", 1730],
  ["mahjong ways", "PGSOFT", 1725],
  ["wild bandito", "PGSOFT", 1720],
  ["wild bounty showdown", "PGSOFT", 1715],
  ["treasures of aztec", "PGSOFT", 1710],
  ["fortune ox", "PGSOFT", 1705],
  ["lucky neko", "PGSOFT", 1700],
  ["chicken road two", "INOUT", 1695],
  ["chicken road gold", "INOUT", 1690],
  ["cricket x", "SMARTSOFT", 1685],
  ["crash live", "ICONIC21", 1680],
  ["gravity roulette", "ICONIC21", 1675],
  ["dragon tiger", "ICONIC21", 1670],
  ["live baccarat", "ICONIC21", 1665],
  ["gravity blackjack", "ICONIC21", 1660],
  ["bet on teen patti", "ICONIC21", 1655],
  ["sugar rush", "PRAGMATIC", 1650],
  ["starlight princess", "PRAGMATIC", 1645],
  ["big bass bonanza", "PRAGMATIC", 1640],
  ["big bass splash", "PRAGMATIC", 1635],
  ["zeus vs hades gods of war", "PRAGMATIC", 1630],
  ["the dog house megaways", "PRAGMATIC", 1625],
  ["the dog house", "PRAGMATIC", 1620],
  ["wolf gold", "PRAGMATIC", 1615],
  ["fruit party", "PRAGMATIC", 1610],
  ["madame destiny megaways", "PRAGMATIC", 1605],
  ["le bandit", "HACKSAW", 1600],
  ["rip city", "HACKSAW", 1595],
  ["chaos crew", "HACKSAW", 1590],
  ["dork unit", "HACKSAW", 1585],
  ["mines", "INOUT", 1580],
  ["plinko 1000", "INOUT", 1575],
  ["plinko x", "SMARTSOFT", 1570],
  ["balloon x", "SMARTSOFT", 1565],
  ["ballonix", "INOUT", 1560],
  ["crash infinity", "POPOK", 1555],
  ["blast", "PASCAL GAMING", 1550],
  ["aviabet", "PASCAL GAMING", 1545],
  ["limbo", "INOUT", 1540],
  ["book of ra", "NOVAMATIC", 1535],
  ["shining crown", "AMUSNET", 1530],
  ["burning hot", "AMUSNET", 1525]
];

const HOT_FEATURED_PRIORITY = [
  "gates of olympus",
  "sweet bonanza",
  "fortune gems",
  "super ace",
  "boxing king",
  "fortune tiger",
  "mahjong ways",
  "sugar rush",
  "starlight princess",
  "big bass",
  "chicken road",
  "mines",
  "plinko",
  "nexustrike",
  "nexusloto"
];

function getHotScore(game: { game_name: string; provider_code: string; type: string }): number {
  const name = game.game_name.toLowerCase();
  const prov = (game.provider_code || "").toUpperCase();
  for (let i = 0; i < HOT_EXACT_RANK.length; i++) {
    const [targetName, targetProv, score] = HOT_EXACT_RANK[i];
    if (name === targetName && (!targetProv || prov === targetProv)) return score;
  }

  for (let i = 0; i < HOT_FEATURED_PRIORITY.length; i++) {
    if (name.includes(HOT_FEATURED_PRIORITY[i])) return 1000 - i * 10;
  }
  if (prov === "SPRIBE" || prov === "EVOLUTION") return 500;
  if (prov === "JILI" || prov === "PGSOFT" || prov === "PRAGMATIC") return 300;
  if (game.type === "SB" || game.type === "LT" || game.type === "FH") return 250;
  return 0;
}

function getCrashScore(game: { game_name: string; provider_code: string; type: string }): number {
  const name = game.game_name.toLowerCase();
  const prov = (game.provider_code || "").toUpperCase();
  const exact: Array<[string, string, number]> = [
    ["aviator", "SPRIBE", 5000],
    ["aviamasters", "BGAMING", 4950],
    ["aviamasters 2", "BGAMING", 4940],
    ["avia fly", "INOUT", 4930],
    ["aviastar", "SMARTSOFT", 4920],
    ["aviabet", "PASCAL GAMING", 4910],
    ["jet x", "SMARTSOFT", 4900],
    ["crash", "ICONIC21", 4890],
    ["crash live", "ICONIC21", 4880],
    ["crash", "PASCAL GAMING", 4870],
    ["crash infinity", "POPOK", 4860],
    ["crash extreme", "POPOK", 4850],
    ["electric crash", "POPOK", 4840],
    ["fortune crash", "POPOK", 4830],
    ["crash poki", "POPOK", 4820],
    ["crashosaurus", "POPOK", 4810],
    ["hezarfen crash", "POPOK", 4800],
    ["halloween crash", "POPOK", 4790],
    ["xmas crash", "POPOK", 4780],
    ["blast", "PASCAL GAMING", 4770],
    ["chartx", "PASCAL GAMING", 4760],
    ["cricket x", "SMARTSOFT", 4750],
    ["cricketer x", "SMARTSOFT", 4740],
    ["balloon x", "SMARTSOFT", 4730],
    ["ballonix", "INOUT", 4720],
    ["first balloon", "POPOK", 4710],
    ["sugar balloon", "PASCAL GAMING", 4700],
    ["helicopter x", "SMARTSOFT", 4690],
    ["lightspeed", "ICONIC21", 4680]
  ];
  for (let i = 0; i < exact.length; i++) {
    if (name === exact[i][0] && (!exact[i][1] || prov === exact[i][1])) return exact[i][2];
  }
  if (name.includes("aviator")) return 4500;
  if (name.includes("avia")) return 4400;
  if (name.includes("crash")) return 4300;
  if (name.includes("jet")) return 4200;
  if (name.includes("balloon")) return 4100;
  return getHotScore(game);
}

function getLiveScore(game: { game_name: string; provider_code: string; type: string }): number {
  const name = game.game_name.toLowerCase();
  const prov = (game.provider_code || "").toUpperCase();
  const exact: Array<[string, string, number]> = [
    ["crazy time", "EVOLUTION", 5050],
    ["ice fishing", "EVOLUTION", 5040],
    ["funky time", "EVOLUTION", 5030],
    ["crazy time", "", 5025],
    ["ice fishing", "", 5020],
    ["funky time", "", 5015],
    ["gravity sic bo", "ICONIC21", 5000],
    ["gravity roulette", "ICONIC21", 4990],
    ["gravity auto roulette", "ICONIC21", 4980],
    ["gravity blackjack", "ICONIC21", 4970],
    ["gravity wheel", "ICONIC21", 4960],
    ["dragon tiger", "ICONIC21", 4950],
    ["live baccarat", "ICONIC21", 4940],
    ["bet on teen patti", "ICONIC21", 4930],
    ["multiplier roulette", "ICONIC21", 4920],
    ["multiplier sic bo", "ICONIC21", 4910],
    ["maxima roulette 4444x", "AMUSNET LIVE", 4900],
    ["jungle trail roulette 2000x", "AMUSNET LIVE", 4890],
    ["eye of ra roulette 2000x", "AMUSNET LIVE", 4880],
    ["vegas roulette 500x", "AMUSNET LIVE", 4870],
    ["showtime roulette 500x", "AMUSNET LIVE", 4860],
    ["greek roulette 500x", "AMUSNET LIVE", 4850],
    ["live roulette", "ICONIC21", 4840],
    ["live european roulette", "AMUSNET LIVE", 4830],
    ["live speed roulette", "AMUSNET LIVE", 4820],
    ["vip live roulette", "AMUSNET LIVE", 4810],
    ["auto roulette", "ICONIC21", 4800],
    ["grand bonus baccarat", "ICONIC21", 4790],
    ["no commission baccarat", "ICONIC21", 4780],
    ["grand bonus blackjack", "ICONIC21", 4770],
    ["vip blackjack", "ICONIC21", 4760],
    ["speed blackjack", "ICONIC21", 4750],
    ["oasis vip blackjack", "ICONIC21", 4740],
    ["blackjack", "ICONIC21", 4730],
    ["sic bo", "ICONIC21", 4720],
    ["cricket roulette", "ICONIC21", 4710],
    ["royal roulette", "ICONIC21", 4700],
    ["dynamic roulette 120x", "AMUSNET LIVE", 4690],
    ["onyx auto roulette", "AMUSNET LIVE", 4680],
    ["top card", "ICONIC21", 4670],
    ["the kickoff", "ICONIC21", 4660],
    ["football thrill", "AMUSNET LIVE", 4650],
    ["extra crown deluxe live", "AMUSNET LIVE", 4640],
    ["vegas gobbler live", "AMUSNET LIVE", 4630]
  ];
  for (let i = 0; i < exact.length; i++) {
    if (name === exact[i][0] && (!exact[i][1] || prov === exact[i][1])) return exact[i][2];
  }
  if (name.startsWith("virtual ") || name.startsWith("instant ")) return 100;
  if (name.includes("vip")) return 500;
  if (name.includes("live")) return 400;
  if (name.includes("roulette") || name.includes("blackjack") || name.includes("baccarat") || name.includes("sic bo")) return 300;
  return getHotScore(game);
}

const FISHING_NAME_RE = /\b(fish\w*|fisher\w*|fisherman|fishing|fishin|bass|bassin|marlin|salmon|trout|pike|shark\w*|carp|crab\w*|lobster|tuna|piranha|octopus|harpoon|hook the fortune|catch the luck|greatest catch|big catch|a big catch|deep sea)\b/i;

function isFishingGame(game: { game_name: string; type: string }): boolean {
  const gt = (game.type || "").toLowerCase();
  if (gt === "fh" || gt === "fishing" || gt === "fish") return true;
  if (gt !== "slot") return false;
  return FISHING_NAME_RE.test(game.game_name || "");
}

function getFishingScore(game: { game_name: string; provider_code: string; type: string }): number {
  const name = game.game_name.toLowerCase();
  const prov = (game.provider_code || "").toUpperCase();
  const exact: Array<[string, string, number]> = [
    ["big bass bonanza", "PRAGMATIC", 5000],
    ["big bass splash", "PRAGMATIC", 4990],
    ["big bass bonanza 1000", "PRAGMATIC", 4980],
    ["big bass splash 1000", "PRAGMATIC", 4970],
    ["bigger bass bonanza", "PRAGMATIC", 4960],
    ["bigger bass splash", "PRAGMATIC", 4950],
    ["fishing", "PASCAL GAMING", 4940],
    ["fishing: the golden net", "PASCAL GAMING", 4930],
    ["big bass amazon xtreme", "PRAGMATIC", 4920],
    ["big bass hold spinner", "PRAGMATIC", 4910],
    ["big bass hold spinner megaways", "PRAGMATIC", 4900],
    ["big bass bonanza megaways", "PRAGMATIC", 4890],
    ["big bass secrets of the golden lake", "PRAGMATIC", 4880],
    ["big bass mission fishin", "PRAGMATIC", 4870],
    ["fishing club", "BGAMING", 4860],
    ["fishing time", "BGAMING", 4850],
    ["winter fishing club", "BGAMING", 4840],
    ["ice fish", "INOUT", 4830],
    ["fishin' frenzy the big catch megaways", "BLUEPRINT", 4820],
    ["fishin' frenzy the big catch 2", "BLUEPRINT", 4810],
    ["fishin' frenzy the big splash", "BLUEPRINT", 4800],
    ["fishin' frenzy even bigger catch", "BLUEPRINT", 4790],
    ["fishin' frenzy fortune play", "BLUEPRINT", 4780],
    ["bigger catch bass fishing", "BLUEPRINT", 4770],
    ["big catch bass fishing", "BLUEPRINT", 4760],
    ["big catch even bigger bass", "BLUEPRINT", 4750],
    ["big catch even bigger bass 2", "BLUEPRINT", 4740],
    ["marlin masters", "HACKSAW", 4730],
    ["marlin masters: the big haul", "HACKSAW", 4720],
    ["le fisherman", "HACKSAW", 4710],
    ["big bass floats my boat", "PRAGMATIC", 4700],
    ["big bass keepingit reel", "PRAGMATIC", 4690],
    ["big bass christmas bash", "PRAGMATIC", 4680],
    ["big bass xmas extreme", "PRAGMATIC", 4670],
    ["christmas big bass bonanza", "PRAGMATIC", 4660],
    ["big bass halloween 3", "PRAGMATIC", 4650],
    ["big bass halloween 2", "PRAGMATIC", 4640],
    ["big bass halloween", "PRAGMATIC", 4630],
    ["big bass double down deluxe", "PRAGMATIC", 4620],
    ["big bass bonanza reel action", "PRAGMATIC", 4610],
    ["big bass day at the races", "PRAGMATIC", 4600],
    ["big bass return to the races", "PRAGMATIC", 4590],
    ["big bass boom", "PRAGMATIC", 4580],
    ["big bass trophy catch", "PRAGMATIC", 4570],
    ["fish eye", "PRAGMATIC", 4560],
    ["fishin reels", "PRAGMATIC", 4550],
    ["win win fish prawn crab", "PGSOFT", 4540],
    ["the greatest catch", "EVOPLAY", 4530],
    ["mega greatest catch", "EVOPLAY", 4520],
    ["mega greatest catch blue marlin", "EVOPLAY", 4510],
    ["lucky bass: mega cash collect™", "PLAYTECH", 4500],
    ["fish tales double catch", "BOOMING", 4490],
    ["fish tales monster bass 10 000", "BOOMING", 4480],
    ["fish tales monster bass", "BOOMING", 4470],
    ["shark time", "ELAGAMES", 4460],
    ["shark time 2", "ELAGAMES", 4450],
    ["fishing frenzy", "MERKUR", 4440],
    ["wild shark", "AMATIC", 4430],
    ["golden fish", "AMATIC", 4420],
    ["sharky", "NOVAMATIC", 4410],
    ["gone bassin': catch & cash", "PENGUINKING", 4400],
    ["bonanza gold carp", "PRAGMATIC", 4390]
  ];
  for (let i = 0; i < exact.length; i++) {
    if (name === exact[i][0] && (!exact[i][1] || prov === exact[i][1])) return exact[i][2];
  }
  if (name.includes("big bass")) return 3500;
  if (name.includes("fishing") || name.includes("fishin'") || name.includes("fishin ")) return 3000;
  if (name.includes("fish") || name.includes("bass") || name.includes("marlin")) return 2500;
  if (name.includes("shark") || name.includes("salmon")) return 2000;
  return getHotScore(game);
}

const LOTTERY_NAME_RE = /\b(lotter\w*|lotto|keno\w*|bingo\w*|scratch\w*|lucky ball|power balls|lava balls|3 numbers|lucky loot|animalitos|thunder ball)\b/i;

function isLotteryGame(game: { game_name: string; type: string }): boolean {
  const gt = (game.type || "").toLowerCase();
  if (gt === "lt" || gt === "lottery" || gt === "lotto") return true;
  if (gt !== "slot") return false;
  return LOTTERY_NAME_RE.test(game.game_name || "");
}

function getLotteryScore(game: { game_name: string; provider_code: string; type: string }): number {
  const name = game.game_name.toLowerCase();
  const prov = (game.provider_code || "").toUpperCase();
  const exact: Array<[string, string, number]> = [
    ["lucky ball", "JILI", 5000],
    ["sweet keno", "INOUT", 4990],
    ["instant keno", "POPOK", 4980],
    ["instant keno", "ICONIC21", 4970],
    ["keno pro 10", "PASCAL GAMING", 4960],
    ["smartplay keno", "KIRON", 4950],
    ["bingo mania", "PRAGMATIC", 4940],
    ["power balls", "ENDORPHINA", 4930],
    ["lava balls", "PRAGMATIC", 4920],
    ["3 numbers", "PLATIPUS", 4910],
    ["lucky loot", "KIRON", 4900],
    ["animalitos", "KIRON", 4890],
    ["ice scratch gold", "BGAMING", 4880],
    ["scratch alpaca silver", "BGAMING", 4870],
    ["luck & magic scratch", "BGAMING", 4860],
    ["3 kings scratch", "BGAMING", 4850],
    ["scratch the bank", "MASCOT", 4840],
    ["ice scratch silver", "BGAMING", 4830],
    ["ice scratch bronze", "BGAMING", 4820],
    ["thunder ball max", "ELAGAMES", 4810],
    ["thunder ball", "ELAGAMES", 4800]
  ];
  for (let i = 0; i < exact.length; i++) {
    if (name === exact[i][0] && (!exact[i][1] || prov === exact[i][1])) return exact[i][2];
  }
  if (name.includes("lotto") || name.includes("lottery")) return 3500;
  if (name.includes("keno")) return 3000;
  if (name.includes("bingo")) return 2800;
  if (name.includes("scratch")) return 2400;
  return getHotScore(game);
}

const SPORT_EXCLUDE_RE = /\b(keno|lucky loot|animalitos|spin and win|3 golden baskets)\b/i;
const SPORT_NAME_RE = /\b(cricket\w*|football\w*|soccer\w*|basket\w*|baseball|tennis|golf|hockey|rugby|boxing|ufc|mma|horse\s*rac\w*|greyhound\w*|motor\s*rac\w*|turf|vfl|penalty|striker|champions\s*cup|world\s*cup|ipl|t20|archery|table\s*tennis|futsal|kabaddi|golden\s*goal|hot\s*soccer|diamond\s*plus\s*football|muay\s*thai|knockout\s*wins|goal\s*kings|the\s*kickoff|pengu\s*sport|gold\s*cup)\b/i;

function isSportGame(game: { game_name: string; provider_code: string; type: string }): boolean {
  const name = game.game_name || "";
  if (SPORT_EXCLUDE_RE.test(name)) return false;
  const gt = (game.type || "").toLowerCase();
  if (gt === "sb" || gt === "sport" || gt === "sports" || gt === "sportsbook") return true;
  if ((game.provider_code || "").toUpperCase() === "KIRON") return true;
  return SPORT_NAME_RE.test(name);
}

function getSportScore(game: { game_name: string; provider_code: string; type: string }): number {
  const name = game.game_name.toLowerCase();
  const prov = (game.provider_code || "").toUpperCase();
  const exact: Array<[string, string, number]> = [
    ["cricket x", "SMARTSOFT", 5000],
    ["cricketer x", "SMARTSOFT", 4990],
    ["cricket road", "INOUT", 4980],
    ["cricket king 18", "JILI", 4970],
    ["cricket sah 75", "JILI", 4960],
    ["boxing king", "JILI", 4950],
    ["shaolin soccer", "PGSOFT", 4940],
    ["ultimate striker", "PGSOFT", 4930],
    ["muay thai champion", "PGSOFT", 4920],
    ["cricket mania", "TOMHORNGAMING", 4910],
    ["hot cricket", "PASCAL GAMING", 4900],
    ["cricket roulette", "ICONIC21", 4890],
    ["cricket", "KIRON", 4880],
    ["football leagues", "KIRON", 4870],
    ["world cup football", "KIRON", 4860],
    ["world cup", "JILI", 4850],
    ["penalty unlimited", "INOUT", 4840],
    ["penalty nations cup", "INOUT", 4830],
    ["penalty duel", "BGAMING", 4820],
    ["penalty duel with julio cesar", "BGAMING", 4810],
    ["football thrill", "AMUSNET LIVE", 4800],
    ["golden goal roulette", "AMUSNET LIVE", 4790],
    ["the kickoff", "ICONIC21", 4780],
    ["champions cup", "PASCAL GAMING", 4770],
    ["striker", "PASCAL GAMING", 4760],
    ["basketball", "KIRON", 4750],
    ["table tennis", "KIRON", 4740],
    ["tennis champions", "SPINOMENAL", 4730],
    ["boxing ring champions", "SPINOMENAL", 4720],
    ["mma champions", "SPINOMENAL", 4710],
    ["american football", "KIRON", 4700],
    ["ice hockey", "KIRON", 4690],
    ["legends hockey shootout", "KIRON", 4680],
    ["dashing derby", "KIRON", 4670],
    ["real horses", "KIRON", 4660],
    ["real dogs", "KIRON", 4650],
    ["platinum hounds", "KIRON", 4640],
    ["horse racing roulette", "KIRON", 4630],
    ["motor racing", "KIRON", 4620],
    ["archery", "KIRON", 4610]
  ];
  for (let i = 0; i < exact.length; i++) {
    if (name === exact[i][0] && (!exact[i][1] || prov === exact[i][1])) return exact[i][2];
  }
  if (name.includes("cricket")) return 4000;
  if (name.includes("football") || name.includes("soccer")) return 3800;
  if (prov === "KIRON") return 3500;
  if (name.includes("boxing") || name.includes("mma") || name.includes("muay thai")) return 3200;
  if (name.includes("tennis") || name.includes("basketball") || name.includes("hockey")) return 3000;
  return getHotScore(game);
}

const nexusProvidersCache = { syncedAt: "", payload: null as any };
const nexusGamesQueryCache = new Map<string, { syncedAt: string; payload: any; cachedAt: number }>();

app.get("/api/nexus/providers", async (_req, res) => {
  try {
    const catalog = await ensureNexusCatalogReady();
    res.setHeader("Cache-Control", "public, max-age=120, stale-while-revalidate=600");
    if (nexusProvidersCache.payload && nexusProvidersCache.syncedAt === String(catalog.syncedAt || "")) {
      return res.json(nexusProvidersCache.payload);
    }
    const categoryCounts: Record<string, number> = { all: catalog.games.length };
    let fhCount = 0;
    let ltCount = 0;
    let sbCount = 0;
    for (const g of catalog.games) {
      const t = (g.type || "slot").toLowerCase();
      categoryCounts[t] = (categoryCounts[t] || 0) + 1;
      if (isFishingGame(g)) fhCount += 1;
      if (isLotteryGame(g)) ltCount += 1;
      if (isSportGame(g)) sbCount += 1;
    }
    if (categoryCounts.crash) {
      categoryCounts["MN"] = categoryCounts.crash;
    }
    if (fhCount > 0) {
      categoryCounts["FH"] = fhCount;
      categoryCounts["fishing"] = fhCount;
    }
    if (ltCount > 0) {
      categoryCounts["LT"] = ltCount;
      categoryCounts["lottery"] = ltCount;
    }
    if (sbCount > 0) {
      categoryCounts["SB"] = sbCount;
      categoryCounts["sport"] = sbCount;
      categoryCounts["sports"] = sbCount;
    }
    const payload = {
      success: true,
      syncedAt: catalog.syncedAt,
      totalGames: catalog.games.length,
      categoryCounts,
      providers: catalog.providers
    };
    nexusProvidersCache.syncedAt = String(catalog.syncedAt || "");
    nexusProvidersCache.payload = payload;
    return res.json(payload);
  } catch (err: any) {
    console.error("[BigBang Providers Error]:", err?.message);
    return res.status(500).json({ success: false, error: err?.message || "Failed to load providers" });
  }
});

app.get("/api/nexus/games", async (req, res) => {
  try {
    const catalog = await ensureNexusCatalogReady();
    const category = String(req.query.category || "all").trim();
    const provider = String(req.query.provider || "ALL").trim().toUpperCase();
    const query = String(req.query.q || "").trim().toLowerCase();
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(240, Math.max(12, parseInt(String(req.query.limit || "60"), 10) || 60));
    const cacheKey = `${catalog.syncedAt || ""}|${category.toLowerCase()}|${provider}|${query}|${page}|${limit}`;
    res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
    const cached = nexusGamesQueryCache.get(cacheKey);
    if (cached && cached.syncedAt === String(catalog.syncedAt || "") && Date.now() - cached.cachedAt < 120000) {
      return res.json(cached.payload);
    }

    let list = catalog.games;

    const catLower = category.toLowerCase();
    if (catLower && catLower !== "all" && catLower !== "hot") {
      if (catLower === "mn" || catLower === "crash") {
        list = list.filter((g) => {
          const gt = (g.type || "").toLowerCase();
          return gt === "crash" || gt === "mn";
        });
      } else if (catLower === "live" || catLower === "casino") {
        list = list.filter((g) => {
          const gt = (g.type || "").toLowerCase();
          return gt === "live" || gt === "casino";
        });
      } else if (catLower === "fh" || catLower === "fishing" || catLower === "fish") {
        list = list.filter(isFishingGame);
      } else if (catLower === "lt" || catLower === "lottery" || catLower === "lotto") {
        list = list.filter(isLotteryGame);
      } else if (catLower === "sb" || catLower === "sport" || catLower === "sports" || catLower === "sportsbook") {
        list = list.filter(isSportGame);
      } else {
        list = list.filter((g) => (g.type || "").toLowerCase() === catLower);
      }
    }

    if (provider && provider !== "ALL") {
      list = list.filter((g) => g.provider_code.toUpperCase() === provider);
    }

    if (query) {
      list = list.filter((g) =>
        g.game_name.toLowerCase().includes(query) ||
        g.provider_name.toLowerCase().includes(query) ||
        g.provider_code.toLowerCase().includes(query) ||
        g.game_code.toLowerCase().includes(query)
      );
    }

    if ((catLower === "mn" || catLower === "crash") && !query) {
      list = [...list].sort((a, b) => getCrashScore(b) - getCrashScore(a));
    } else if ((catLower === "live" || catLower === "casino") && !query) {
      list = [...list].sort((a, b) => getLiveScore(b) - getLiveScore(a));
    } else if ((catLower === "fh" || catLower === "fishing" || catLower === "fish") && !query) {
      list = [...list].sort((a, b) => getFishingScore(b) - getFishingScore(a));
    } else if ((catLower === "lt" || catLower === "lottery" || catLower === "lotto") && !query) {
      list = [...list].sort((a, b) => getLotteryScore(b) - getLotteryScore(a));
    } else if ((catLower === "sb" || catLower === "sport" || catLower === "sports" || catLower === "sportsbook") && !query) {
      list = [...list].sort((a, b) => getSportScore(b) - getSportScore(a));
    } else if ((catLower === "hot" || catLower === "slot" || catLower === "slots") && !query) {
      list = [...list].sort((a, b) => getHotScore(b) - getHotScore(a));
    }

    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * limit;
    const items = list.slice(offset, offset + limit);

    const responsePayload = {
      success: true,
      syncedAt: catalog.syncedAt,
      total,
      page: safePage,
      limit,
      totalPages,
      hasMore: offset + items.length < total,
      games: items
    };
    if (nexusGamesQueryCache.size > 300) {
      const oldestKey = nexusGamesQueryCache.keys().next().value;
      if (oldestKey) nexusGamesQueryCache.delete(oldestKey);
    }
    nexusGamesQueryCache.set(cacheKey, { syncedAt: String(catalog.syncedAt || ""), payload: responsePayload, cachedAt: Date.now() });
    return res.json(responsePayload);
  } catch (err: any) {
    console.error("[NexusGGR Games Error]:", err?.message);
    return res.status(500).json({ success: false, error: err?.message || "Failed to load games" });
  }
});

app.post("/api/nexus/sync", requireAdmin, async (_req, res) => {
  try {
    try {
      getNexusConfig();
    } catch {
      return res.json({
        success: true,
        syncedAt: "",
        providerCount: 0,
        gameCount: 0
      });
    }
    const catalog = await syncNexusCatalog();
    nexusProvidersCache.syncedAt = "";
    nexusProvidersCache.payload = null;
    nexusGamesQueryCache.clear();
    return res.json({
      success: true,
      syncedAt: catalog.syncedAt,
      providerCount: catalog.providers.length,
      gameCount: catalog.games.length
    });
  } catch (err: any) {
    const errMsg = String(err?.message || "");
    const cached = getCachedNexusCatalog(true);
    if (cached && cached.games.length > 0) {
      console.warn("[NexusGGR Sync Fallback]: Using cached catalog because upstream sync was unavailable:", errMsg);
      return res.json({
        success: true,
        cached: true,
        syncedAt: cached.syncedAt,
        providerCount: cached.providers.length,
        gameCount: cached.games.length
      });
    }
    console.error("[NexusGGR Sync Error]:", errMsg);
    return res.status(500).json({ success: false, error: errMsg || "Failed to sync catalog" });
  }
});

const processedNexusTxnIds = new Set<string>();
const nexusCallbackLogs: Array<Record<string, any>> = [];

function recordNexusCallbackLog(entry: Record<string, any>) {
  nexusCallbackLogs.unshift({ ts: new Date().toISOString(), ...entry });
  if (nexusCallbackLogs.length > 25) nexusCallbackLogs.length = 25;
}

app.get("/api/nexus/callback-check", requireAdmin, async (req, res) => {
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").trim();
  const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https").split(",")[0].trim();
  const origin = host ? `${proto}://${host}` : "";
  const account = await fetchBigBangAccountStatus();
  return res.json({
    success: true,
    sandboxOnly: true,
    bdtPerUsd: getBigBangBdtPerUsd(),
    bigbangAccount: account,
    recommendedCallbacks: {
      user_data: origin ? `${origin}/api/bigbang/user-data` : "/api/bigbang/user-data",
      balance_change: origin ? `${origin}/api/bigbang/balance-change` : "/api/bigbang/balance-change"
    },
    receivedCount: nexusCallbackLogs.length,
    recent: nexusCallbackLogs
  });
});

type TransferSessionRecord = {
  mainBalance: number;
  reservedBalance: number;
  baselineDebit: number;
  lastNexusBal: number;
  openedAt: number;
};

const TRANSFER_SESSIONS_FILE = path.join(process.cwd(), "data", "nexus_transfer_sessions.json");
const nexusUserLocks = new Map<string, Promise<any>>();
const activeTransferSessions = new Map<string, TransferSessionRecord>();

function loadTransferSessionsFromDisk() {
  try {
    if (!fs.existsSync(TRANSFER_SESSIONS_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(TRANSFER_SESSIONS_FILE, "utf8"));
    if (raw && typeof raw === "object") {
      const now = Date.now();
      for (const [k, v] of Object.entries<any>(raw)) {
        if (!v || typeof v !== "object") continue;
        const openedAt = Number(v.openedAt || 0);
        if (openedAt && now - openedAt < 24 * 60 * 60 * 1000) {
          activeTransferSessions.set(k, {
            mainBalance: Number(v.mainBalance || 0) || 0,
            reservedBalance: Math.max(0, Number(v.reservedBalance || 0) || 0),
            baselineDebit: Number(v.baselineDebit || 0) || 0,
            lastNexusBal: Math.max(0, Number(v.lastNexusBal || 0) || 0),
            openedAt
          });
        }
      }
    }
  } catch (err) {
    console.warn("[NexusGGR] Failed reading transfer sessions:", (err as Error)?.message);
  }
}

function saveTransferSessionsToDisk() {
  try {
    fs.mkdirSync(path.dirname(TRANSFER_SESSIONS_FILE), { recursive: true });
    const obj: Record<string, TransferSessionRecord> = {};
    for (const [k, v] of activeTransferSessions.entries()) {
      obj[k] = v;
    }
    fs.writeFileSync(TRANSFER_SESSIONS_FILE, JSON.stringify(obj, null, 2), "utf8");
  } catch (err) {
    console.warn("[NexusGGR] Failed saving transfer sessions:", (err as Error)?.message);
  }
}

loadTransferSessionsFromDisk();

function signTransferSessionToken(payload: { u: string; r: number; b: number; o: number }): string {
  try {
    const { agentToken } = getNexusConfig();
    const dataB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
    const sig = crypto.createHmac("sha256", agentToken).update(dataB64).digest("base64url");
    return `${dataB64}.${sig}`;
  } catch {
    return "";
  }
}

function verifyTransferSessionToken(token: string, expectedUserCode: string): { u: string; r: number; b: number; o: number } | null {
  try {
    if (!token || typeof token !== "string" || !token.includes(".")) return null;
    const [dataB64, sig] = token.split(".", 2);
    if (!dataB64 || !sig) return null;
    const { agentToken } = getNexusConfig();
    const expectedSig = crypto.createHmac("sha256", agentToken).update(dataB64).digest("base64url");
    if (sig.length !== expectedSig.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(dataB64, "base64url").toString("utf8"));
    if (!parsed || parsed.u !== expectedUserCode) return null;
    const openedAt = Number(parsed.o || 0);
    if (!openedAt || Date.now() - openedAt > 24 * 60 * 60 * 1000) return null;
    return {
      u: String(parsed.u),
      r: Math.max(0, Number(parsed.r || 0) || 0),
      b: Number(parsed.b || 0) || 0,
      o: openedAt
    };
  } catch {
    return null;
  }
}

async function withNexusUserLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = nexusUserLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((res) => { release = res; });
  nexusUserLocks.set(key, next);
  try {
    await prev.catch(() => {});
    return await fn();
  } finally {
    release();
    if (nexusUserLocks.get(key) === next) {
      nexusUserLocks.delete(key);
    }
  }
}

app.post("/api/nexus/launch", requireAuth, async (req: any, res) => {
  try {
    const body = req.body || {};
    const providerCode = String(body.provider_code || "").trim();
    const gameCode = String(body.game_code ?? "").trim();
    if (!providerCode) {
      return res.status(400).json({ success: false, error: "provider_code is required" });
    }
    const reqRawUid = String(body.uid || "").trim();
    const reqRawUsername = String(body.username || "").trim();
    if ((reqRawUid || reqRawUsername) && !isOwnedByAuth(req.auth, reqRawUid, reqRawUsername)) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }
    const rawUid = req.auth.isAdmin && reqRawUid && !isGenericUid(reqRawUid) ? reqRawUid : req.auth.uid;
    const rawUsername = reqRawUsername;
    const preferredUser = (rawUid && !isGenericUid(rawUid))
      ? rawUid
      : (rawUsername && !isGenericUid(rawUsername) ? rawUsername : "");
    const userCode = preferredUser
      ? `sn_${preferredUser}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 48)
      : "demo_player_sn777";

    const out = await withNexusUserLock(userCode, async () => {
      if (rawUid && rawUsername && !isGenericUid(rawUid) && !isGenericUid(rawUsername)) {
        const cleanKey = userCode.startsWith("sn_") ? userCode.slice(3) : userCode;
        const store = getLocalUsersStore();
        if (store[rawUid]) {
          saveLocalUserStore(rawUid, { username: rawUsername });
        }
        if (cleanKey && cleanKey !== rawUid && store[rawUid] && !store[cleanKey]) {
          saveLocalUserStore(cleanKey, {
            ...(rawUsername ? { username: rawUsername } : {}),
            balance: String(store[rawUid].balance ?? "0.00")
          });
        }
      }

      const resolved = await resolveNexusUser(userCode);

      // If previous game session didn't emit a clean close, reconcile any un-polled NexusGGR win/loss before starting new session
      const prevSession = activeTransferSessions.get(userCode);
      if (prevSession) {
        const preCheck = await getNexusUserBalance(userCode).catch(() => null);
        if (preCheck && preCheck.mode === "transfer" && preCheck.validUser && preCheck.balance !== null) {
          const delta = Number((preCheck.balance - prevSession.lastNexusBal).toFixed(2));
          if (Math.abs(delta) >= 0.01) {
            resolved.balance = Math.max(0, Number((resolved.balance + delta).toFixed(2)));
            updateLocalUserBalance(resolved.uid, resolved.balance, 0, true, "গেম ব্যালেন্স সমন্বয়");
            saveLocalUserStore(resolved.uid, {
              ...(resolved.username && !isGenericUid(resolved.username) ? { username: resolved.username } : {}),
              balance: resolved.balance.toFixed(2),
              _forceBalance: true,
              lastNexusTxAt: Date.now()
            });
          }
        }
      }

      let walletMode: "seamless" | "transfer" = "seamless";
      const syncRes = await transferSyncToNexus(userCode, resolved.balance);
      walletMode = syncRes.mode;

      let reservedBalance = 0;
      let nexusBalance = Number(resolved.balance.toFixed(2));
      let baselineDebit = 0;
      let capped = false;
      let sessionToken = "";

      if (walletMode === "transfer") {
        if (!syncRes.depositOk || syncRes.balance === null) {
          throw new Error(syncRes.error || "মূল ব্যালেন্স গেমে ট্রান্সফার করা যায়নি।");
        }
        const openedAt = Date.now();
        reservedBalance = Number(syncRes.reservedBalance.toFixed(2));
        nexusBalance = Number(syncRes.balance.toFixed(2));
        baselineDebit = syncRes.totalDebit;
        capped = syncRes.capped;
        const totalAfterSync = Number((reservedBalance + nexusBalance).toFixed(2));
        activeTransferSessions.set(userCode, {
          mainBalance: totalAfterSync,
          reservedBalance,
          baselineDebit,
          lastNexusBal: nexusBalance,
          openedAt
        });
        saveTransferSessionsToDisk();
        sessionToken = signTransferSessionToken({
          u: userCode,
          r: reservedBalance,
          b: baselineDebit,
          o: openedAt
        });
      } else {
        if (activeTransferSessions.delete(userCode)) {
          saveTransferSessionsToDisk();
        }
      }

      const origin = String(req.headers.origin || "").trim();
      const lobbyUrl = origin && /^https?:\/\//i.test(origin) ? origin : undefined;
      const bdtPerUsd = getBigBangBdtPerUsd();
      const usdEquivalent = await syncBigBangSandboxWalletFromUser(userCode, resolved.balance, bdtPerUsd, resolved.found);

      const result = await launchNexusGame({
        userCode,
        providerCode,
        gameCode,
        gameId: body.game_id,
        lang: String(body.lang || "en").trim(),
        lobbyUrl
      });
      return {
        ...result,
        user_code: userCode,
        walletMode: "seamless",
        balance: Number(resolved.balance.toFixed(2)),
        usdBalance: usdEquivalent.toFixed(2),
        currency: "USD",
        bdtPerUsd,
        reservedBalance: 0,
        capped: false,
        baselineDebit: 0
      };
    });

    return res.json(out);
  } catch (err: any) {
    console.info("[BigBang Launch]:", err?.message);
    return res.status(400).json({ success: false, error: err?.message || "Failed to launch game" });
  }
});

app.post("/api/nexus/transfer-sync", requireAuth, async (req: any, res) => {
  try {
    const body = req.body || {};
    const reqRawUid = String(body.uid || "").trim();
    const rawUsername = String(body.username || "").trim();
    if ((reqRawUid || rawUsername) && !isOwnedByAuth(req.auth, reqRawUid, rawUsername)) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }
    const rawUid = req.auth.isAdmin && reqRawUid && !isGenericUid(reqRawUid) ? reqRawUid : req.auth.uid;
    const providerCode = String(body.provider_code || body.providerCode || "game").trim() || "game";
    const preferredUser = (rawUid && !isGenericUid(rawUid))
      ? rawUid
      : (rawUsername && !isGenericUid(rawUsername) ? rawUsername : "");
    if (!preferredUser) {
      return res.json({ success: true, mode: "seamless", balance: null });
    }
    const userCode = `sn_${preferredUser}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 48);
    const isClose = Boolean(body.close);

    const out = await withNexusUserLock(userCode, async () => {
      const session = activeTransferSessions.get(userCode);
      const verifiedToken = verifyTransferSessionToken(String(body.sessionToken || ""), userCode);
      const user = await resolveNexusUser(userCode);
      const clientExpectedRaw = body.expectedBalance !== undefined && body.expectedBalance !== null && body.expectedBalance !== ""
        ? Number(String(body.expectedBalance).replace(/[^0-9.-]/g, ""))
        : NaN;
      const hasActiveOverlaySession = Boolean(session) || Boolean(verifiedToken) || Number.isFinite(clientExpectedRaw);

      // Guard: if there is NO active transfer session, strictly preserve stored main balance!
      if (!hasActiveOverlaySession) {
        return {
          success: true,
          mode: "idle",
          balance: user.balance.toFixed(2),
          serverAuthority: false
        };
      }

      const reservedBalance = session ? session.reservedBalance : (verifiedToken ? verifiedToken.r : 0);
      const lastNexusBalBeforePull = session
        ? session.lastNexusBal
        : Math.max(0, Number((user.balance - reservedBalance).toFixed(2)));
      const sessionOpenedAt = session
        ? session.openedAt
        : (verifiedToken ? verifiedToken.o : (Number(body.openedAt || 0) || 0));
      const baselineDebit = session
        ? session.baselineDebit
        : (verifiedToken ? verifiedToken.b : (Number.isFinite(Number(body.baselineDebit)) ? Number(body.baselineDebit) : 0));

      if (isClose) {
        if (activeTransferSessions.delete(userCode)) {
          saveTransferSessionsToDisk();
        }
      }

      const pull = await transferPullFromNexus(userCode, isClose);
      if (pull.mode === "seamless") {
        if (activeTransferSessions.delete(userCode)) {
          saveTransferSessionsToDisk();
        }
        return { success: true, mode: "seamless", balance: null };
      }

      // Guard: if API returned invalid/missing user object, preserve stored main balance!
      if (!pull.validUser || pull.balance === null) {
        return {
          success: true,
          mode: "transfer",
          balance: user.balance.toFixed(2),
          reservedBalance: reservedBalance.toFixed(2),
          serverAuthority: false
        };
      }

      const withinInitialSettle = Boolean(sessionOpenedAt && (Date.now() - sessionOpenedAt < 4000));

      // Guard: only ignore a transient 0 during the first 4 seconds right after launch while deposit settles;
      // after 4s or on game close, always trust NexusGGR's actual remaining balance so bets/losses deduct accurately!
      if (!isClose && withinInitialSettle && pull.balance === 0 && lastNexusBalBeforePull > 0 && pull.totalDebit <= baselineDebit) {
        return {
          success: true,
          mode: "transfer",
          balance: user.balance.toFixed(2),
          reservedBalance: reservedBalance.toFixed(2),
          serverAuthority: false
        };
      }

      const nexusBal = Math.max(0, Number(pull.balance.toFixed(2)));
      const newBal = Math.max(0, Number((reservedBalance + nexusBal).toFixed(2)));
      if (session && !isClose) {
        session.lastNexusBal = nexusBal;
        session.mainBalance = newBal;
        saveTransferSessionsToDisk();
      }

      const changed = Math.abs(newBal - user.balance) >= 0.01;
      if (changed || isClose) {
        const nowIso = new Date().toISOString();
        updateLocalUserBalance(user.uid, newBal, 0, true, `গেম ব্যালেন্স সিঙ্ক (${providerCode})`);
        saveLocalUserStore(user.uid, {
          ...(user.username && !isGenericUid(user.username) ? { username: user.username } : {}),
          balance: newBal.toFixed(2),
          _forceBalance: true,
          lastNexusTxAt: Date.now()
        });
        if (user.uid && onlineUsersTracker.has(user.uid)) {
          const t = onlineUsersTracker.get(user.uid);
          if (t) t.balance = newBal.toFixed(2);
        }

        if (user.uid && !isGenericUid(user.uid)) {
          safeFirestoreSet("users", user.uid, { balance: newBal.toFixed(2), userBalance: newBal.toFixed(2), mainBalance: newBal.toFixed(2), balanceUpdatedAt: nowIso, lastGameActivity: nowIso }).catch(() => {});
        }
      }

      return {
        success: true,
        mode: "transfer",
        balance: newBal.toFixed(2),
        nexusBalance: nexusBal.toFixed(2),
        reservedBalance: reservedBalance.toFixed(2),
        totalDebit: pull.totalDebit,
        serverAuthority: true
      };
    });

    return res.json(out);
  } catch (err: any) {
    return res.json({ success: false, error: err?.message || "Transfer sync failed" });
  }
});

async function resolveNexusUser(userCodeRaw: string): Promise<{ uid: string; username: string; balance: number; found: boolean }> {
  const code = String(userCodeRaw || "").trim();
  const clean = code.startsWith("sn_") ? code.slice(3) : code;

  let foundUid = "";
  let foundUsername = clean;
  let balance = 0;
  let found = false;
  let hasAuthoritativeNexusTx = false;
  let localBestTxTs = 0;

  // 1. Check local users store (exact key, lowercase, and field scan)
  const store = getLocalUsersStore();
  const cleanLower = clean.toLowerCase();
  const codeLower = code.toLowerCase();
  const candidates = [clean, cleanLower, code, codeLower];
  for (const c of candidates) {
    const u = store[c];
    if (u) {
      found = true;
      if (u.uid && !isGenericUid(u.uid)) foundUid = u.uid;
      if (u.username && !isGenericUid(u.username)) foundUsername = u.username;
      const b = parseBalNum(u.balance);
      const txTs = Number(u.lastNexusTxAt || 0);
      if (txTs && (Date.now() - txTs < 300000) && b !== null) {
        balance = b;
        localBestTxTs = txTs;
        hasAuthoritativeNexusTx = true;
        break;
      }
      if (b !== null && (!hasAuthoritativeNexusTx && txTs >= localBestTxTs)) {
        balance = b;
        localBestTxTs = txTs;
      }
    }
  }
  if (!foundUid || !hasAuthoritativeNexusTx) {
    for (const v of Object.values<any>(store)) {
      if (!v || typeof v !== "object") continue;
      if (
        v.uid === clean ||
        v.id === clean ||
        (v.username && String(v.username).toLowerCase() === cleanLower)
      ) {
        found = true;
        if (v.uid && !isGenericUid(v.uid)) foundUid = v.uid;
        if (v.username && !isGenericUid(v.username)) foundUsername = v.username;
        const b = parseBalNum(v.balance);
        const txTs = Number(v.lastNexusTxAt || 0);
        if (txTs && (Date.now() - txTs < 300000) && b !== null) {
          balance = b;
          localBestTxTs = txTs;
          hasAuthoritativeNexusTx = true;
          break;
        }
        if (b !== null && txTs >= localBestTxTs) {
          balance = b;
          localBestTxTs = txTs;
        }
      }
    }
  }

  // 2. Check Firestore via REST API first (reliable without Admin IAM), using timestamp reconciliation so lower post-loss balances win
  const fsTargetId = foundUid || clean;
  if (!hasAuthoritativeNexusTx && fsTargetId && !isGenericUid(fsTargetId)) {
    try {
      if (Date.now() >= firestoreQuotaExceededUntil) {
        const fsDocDefault = await firestoreRestGet("users", fsTargetId, DEFAULT_FS_DB_ID);
        if (fsDocDefault) {
          found = true;
          foundUid = fsTargetId;
          if (fsDocDefault.username && !isGenericUid(String(fsDocDefault.username))) {
            foundUsername = String(fsDocDefault.username);
          }
          const b = parseBalNum(fsDocDefault.balance);
          const fsActivityMs = getDocBalanceTs(fsDocDefault);
          if (b !== null && ((localBestTxTs === 0 && fsActivityMs > 0) || (fsActivityMs > 0 && fsActivityMs > localBestTxTs))) {
            balance = b;
            localBestTxTs = Math.max(localBestTxTs, fsActivityMs);
            updateLocalUserBalance(foundUid, balance, 0, true);
          }
        } else if (CUSTOM_FS_DB_ID !== DEFAULT_FS_DB_ID) {
          const fsDocCustom = await firestoreRestGet("users", fsTargetId, CUSTOM_FS_DB_ID);
          if (fsDocCustom) {
            found = true;
            foundUid = fsTargetId;
            if (fsDocCustom.username && !isGenericUid(String(fsDocCustom.username))) {
              foundUsername = String(fsDocCustom.username);
            }
            const b = parseBalNum(fsDocCustom.balance);
            const fsActivityMs = getDocBalanceTs(fsDocCustom);
            if (b !== null && ((localBestTxTs === 0 && fsActivityMs > 0) || (fsActivityMs > 0 && fsActivityMs > localBestTxTs))) {
              balance = b;
              localBestTxTs = Math.max(localBestTxTs, fsActivityMs);
              updateLocalUserBalance(foundUid, balance, 0, true);
            }
          }
        }
      }
    } catch (err: any) {
      console.warn("[resolveNexusUser REST Check]:", err?.message);
    }

    if (!found || !foundUid || balance === 0) {
      try {
        const adminApp = getFirebaseAdmin();
        if (adminApp && Date.now() >= firestoreQuotaExceededUntil) {
          const fsDb = adminApp.firestore();
          const withFsTimeout = <T>(p: Promise<T>): Promise<T | null> =>
            Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), 2000))]);
          if (clean.length >= 20) {
            const docSnap = await withFsTimeout<any>(fsDb.collection("users").doc(clean).get());
            if (docSnap && docSnap.exists) {
              const d = docSnap.data();
              found = true;
              foundUid = docSnap.id;
              foundUsername = d?.username || foundUsername;
              const b = parseBalNum(d?.balance);
              const fsActivityMs = Math.max(
                Date.parse(String(d?.lastGameActivity || "")) || 0,
                Date.parse(String(d?.updatedAt || "")) || 0
              );
              if (b !== null && (localBestTxTs === 0 || fsActivityMs >= localBestTxTs)) {
                balance = b;
              }
            }
          }
          if (!foundUid || balance === 0) {
            const qSnap = await withFsTimeout<any>(fsDb.collection("users").where("username", "==", foundUsername).limit(1).get());
            if (qSnap && !qSnap.empty) {
              const docSnap = qSnap.docs[0];
              const d = docSnap.data();
              found = true;
              foundUid = docSnap.id;
              const b = parseBalNum(d?.balance);
              const fsActivityMs = Math.max(
                Date.parse(String(d?.lastGameActivity || "")) || 0,
                Date.parse(String(d?.updatedAt || "")) || 0
              );
              if (b !== null && (localBestTxTs === 0 || fsActivityMs >= localBestTxTs)) {
                balance = b;
              }
            }
          }
        }
      } catch (err: any) {
        console.warn("[resolveNexusUser FS Check]:", err?.message);
      }
    }
  }

  return {
    uid: foundUid || clean,
    username: foundUsername,
    balance: Number(balance.toFixed(2)),
    found
  };
}

function isBigBangBalanceChangeBody(body: any): boolean {
  if (!body || typeof body !== "object") return false;
  return Boolean(
    typeof body.username === "string" &&
    body.transaction_id !== undefined &&
    body.amount !== undefined &&
    typeof body.signature === "string"
  );
}

function isNexusSeamlessBody(body: any): boolean {
  if (!body || typeof body !== "object") return false;
  if (isBigBangBalanceChangeBody(body)) return true;
  const m = String(body.method || "").toLowerCase().trim();
  return m === "user_balance" || m === "get_balance" || m === "balance" || m === "transaction" || m === "bet_win" || m === "bet" || m === "win";
}

type BigBangSandboxWalletRecord = {
  usdBalance: number;
  lastSeededBdt: number;
  updatedAt: string;
};

const BIGBANG_WALLETS_FILE = path.join(process.cwd(), "data", "bigbang_sandbox_wallets.json");
const BIGBANG_TXNS_FILE = path.join(process.cwd(), "data", "bigbang_sandbox_txns.json");
const bigbangSandboxWallets = new Map<string, BigBangSandboxWalletRecord>();
const bigbangAppliedTxns = new Map<string, number>();
const bigbangSeenNonces = new Map<string, number>();

function loadBigBangSandboxState() {
  try {
    if (fs.existsSync(BIGBANG_WALLETS_FILE)) {
      const raw = JSON.parse(fs.readFileSync(BIGBANG_WALLETS_FILE, "utf8"));
      if (raw && typeof raw === "object") {
        for (const [k, v] of Object.entries<any>(raw)) {
          if (v && typeof v === "object" && Number.isFinite(Number(v.usdBalance))) {
            bigbangSandboxWallets.set(k, {
              usdBalance: Math.max(0, Number(v.usdBalance)),
              lastSeededBdt: Math.max(0, Number(v.lastSeededBdt || 0)),
              updatedAt: String(v.updatedAt || new Date().toISOString())
            });
          }
        }
      }
    }
  } catch (err) {
    console.warn("[BigBang] Failed reading sandbox wallets:", (err as Error)?.message);
  }
  try {
    if (fs.existsSync(BIGBANG_TXNS_FILE)) {
      const raw = JSON.parse(fs.readFileSync(BIGBANG_TXNS_FILE, "utf8"));
      if (raw && typeof raw === "object") {
        for (const [k, v] of Object.entries<any>(raw)) {
          if (Number.isFinite(Number(v))) {
            bigbangAppliedTxns.set(k, Number(v));
          }
        }
      }
    }
  } catch (err) {
    console.warn("[BigBang] Failed reading sandbox txns:", (err as Error)?.message);
  }
}

function saveBigBangSandboxWallets() {
  try {
    fs.mkdirSync(path.dirname(BIGBANG_WALLETS_FILE), { recursive: true });
    const obj: Record<string, BigBangSandboxWalletRecord> = {};
    for (const [k, v] of bigbangSandboxWallets.entries()) {
      obj[k] = v;
    }
    fs.writeFileSync(BIGBANG_WALLETS_FILE, JSON.stringify(obj, null, 2), "utf8");
  } catch (err) {
    console.warn("[BigBang] Failed saving sandbox wallets:", (err as Error)?.message);
  }
}

function saveBigBangAppliedTxns() {
  try {
    fs.mkdirSync(path.dirname(BIGBANG_TXNS_FILE), { recursive: true });
    const entries = Array.from(bigbangAppliedTxns.entries()).slice(-5000);
    const obj: Record<string, number> = {};
    for (const [k, v] of entries) {
      obj[k] = v;
    }
    fs.writeFileSync(BIGBANG_TXNS_FILE, JSON.stringify(obj, null, 2), "utf8");
  } catch (err) {
    console.warn("[BigBang] Failed saving sandbox txns:", (err as Error)?.message);
  }
}

loadBigBangSandboxState();

function bdtToUsd(bdt: number, bdtPerUsd: number): number {
  const safeBdt = Math.max(0, Number(bdt) || 0);
  return Math.round((safeBdt / Math.max(1, bdtPerUsd)) * 100) / 100;
}

async function syncBigBangSandboxWalletFromUser(
  userCode: string,
  bdtBalance: number,
  bdtPerUsd: number,
  found: boolean
): Promise<number> {
  const key = String(userCode || "").trim();
  if (!key) return 0;
  const freshUsd = bdtToUsd(bdtBalance, bdtPerUsd);
  const existing = bigbangSandboxWallets.get(key);
  if (!existing) {
    if (found || bdtBalance > 0) {
      bigbangSandboxWallets.set(key, {
        usdBalance: freshUsd,
        lastSeededBdt: Number(bdtBalance.toFixed(2)),
        updatedAt: new Date().toISOString()
      });
      saveBigBangSandboxWallets();
    }
    return freshUsd;
  }
  // Resync only if the website BDT balance changed externally (e.g. deposit/admin update)
  if (Math.abs(Number(bdtBalance.toFixed(2)) - existing.lastSeededBdt) >= 0.01) {
    existing.usdBalance = freshUsd;
    existing.lastSeededBdt = Number(bdtBalance.toFixed(2));
    existing.updatedAt = new Date().toISOString();
    bigbangSandboxWallets.set(key, existing);
    saveBigBangSandboxWallets();
  }
  return existing.usdBalance;
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const normA = a.trim().toLowerCase();
  const normB = b.trim().toLowerCase();
  if (normA.length !== normB.length) return false;
  return crypto.timingSafeEqual(Buffer.from(normA, "utf8"), Buffer.from(normB, "utf8"));
}

function verifyOptionalBigBangHeaders(req: any, apiKey: string, payloadStr: string): { ok: boolean; error?: string } {
  const xSig = String(req.headers["x-signature"] || "").trim();
  const xTs = String(req.headers["x-timestamp"] || "").trim();
  const xNonce = String(req.headers["x-nonce"] || "").trim();

  if (xSig && xTs && xNonce) {
    const tsNum = Number(xTs);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > 60) {
      return { ok: false, error: "expired signature timestamp" };
    }
    const nonceKey = `${xTs}:${xNonce}`;
    const prevSeen = bigbangSeenNonces.get(nonceKey);
    if (prevSeen && Date.now() - prevSeen < 65000) {
      return { ok: false, error: "replayed nonce" };
    }
    const expected = crypto.createHmac("sha256", apiKey).update(`${xTs}.${xNonce}.${payloadStr}`).digest("hex");
    if (!timingSafeHexEqual(expected, xSig)) {
      return { ok: false, error: "bad header signature" };
    }
    bigbangSeenNonces.set(nonceKey, Date.now());
    if (bigbangSeenNonces.size > 500) {
      const cutoff = Date.now() - 70000;
      for (const [k, t] of bigbangSeenNonces.entries()) {
        if (t < cutoff) bigbangSeenNonces.delete(k);
      }
    }
  }
  return { ok: true };
}

async function handleBigBangUserData(req: any, res: any) {
  try {
    const username = String(req.query?.username || req.query?.user_token || "").trim();
    if (!username) {
      return res.status(400).json({ error: "username is required" });
    }

    const apiKey = getBigBangApiKey();
    if (!apiKey) {
      return res.status(500).json({ error: "BigBang API key not configured" });
    }
    const hdrCheck = verifyOptionalBigBangHeaders(req, apiKey, username);
    if (!hdrCheck.ok) {
      recordNexusCallbackLog({
        path: req.path,
        provider: "bigbang",
        method: "user_data",
        username,
        authMatched: false,
        error: hdrCheck.error
      });
      return res.status(401).json({ error: hdrCheck.error || "bad signature" });
    }
    const hasHeaderSig = Boolean(req.headers["x-signature"] && req.headers["x-timestamp"] && req.headers["x-nonce"]);
    const providedApiKeyHeader = String(req.headers["x-api-key"] || "").trim();
    const querySig = String(req.query?.signature || "").trim();
    const expectedQuerySig = crypto.createHmac("sha256", apiKey).update(username).digest("hex");
    const hasValidAuth =
      hasHeaderSig ||
      Boolean(providedApiKeyHeader && timingSafeHexEqual(providedApiKeyHeader, apiKey)) ||
      Boolean(querySig && timingSafeHexEqual(expectedQuerySig, querySig));
    if (!hasValidAuth) {
      recordNexusCallbackLog({
        path: req.path,
        provider: "bigbang",
        method: "user_data",
        username,
        authMatched: false,
        error: "missing signature"
      });
      return res.status(401).json({ error: "signature required" });
    }

    const bdtPerUsd = getBigBangBdtPerUsd();
    const lookupName = username.startsWith("sbx_") ? username.slice(4) : username;
    const user = await resolveNexusUser(lookupName);
    let existingWallet = bigbangSandboxWallets.get(username) || bigbangSandboxWallets.get(lookupName);

    if (!user.found && !existingWallet) {
      recordNexusCallbackLog({
        path: req.path,
        provider: "bigbang",
        method: "user_data",
        username,
        authMatched: true,
        status: 404,
        error: "unknown user"
      });
      return res.status(404).json({ error: "unknown user" });
    }

    const usdBal = existingWallet && !user.found
      ? existingWallet.usdBalance
      : await syncBigBangSandboxWalletFromUser(lookupName, user.balance, bdtPerUsd, user.found);

    recordNexusCallbackLog({
      path: req.path,
      provider: "bigbang",
      method: "user_data",
      username,
      resolvedUid: user.uid,
      authMatched: true,
      bdtBalance: user.balance,
      usdBalance: usdBal,
      currency: "USD"
    });

    const fixedUsd = usdBal.toFixed(2);
    return res.status(200).json({
      username,
      balance: fixedUsd,
      currency: "USD",
      Username: username,
      Balance: Number(fixedUsd)
    });
  } catch (err: any) {
    console.error("[BigBang user_data Error]:", err?.message);
    return res.status(500).json({ error: err?.message || "user_data lookup failed" });
  }
}

async function handleBigBangBalanceChange(req: any, res: any) {
  try {
    const p = req.body || {};
    const apiKey = getBigBangApiKey();

    if (!apiKey || !isSandboxKey(apiKey)) {
      return res.status(403).json({ error: "live mode is disabled; sandbox only" });
    }

    const username = String(p.username ?? "").trim();
    const amountRaw = p.amount;
    const game = String(p.game ?? "");
    const gameCategory = String(p.game_category ?? "");
    const transactionId = String(p.transaction_id ?? "").trim();
    const providedSig = String(p.signature ?? "").trim();

    if (!username || !transactionId || amountRaw === undefined || amountRaw === null) {
      return res.status(400).json({ error: "missing required balance_change fields" });
    }

    const rawBodyStr = req.rawBody ? Buffer.from(req.rawBody).toString("utf8") : JSON.stringify(p);
    const xBodySig = String(req.headers["x-body-signature"] || "").trim();
    if (xBodySig) {
      const expectedRawSig = crypto.createHmac("sha256", apiKey).update(req.rawBody || rawBodyStr).digest("hex");
      if (!timingSafeHexEqual(expectedRawSig, xBodySig)) {
        return res.status(401).json({ error: "bad body signature" });
      }
    }

    const hdrCheck = verifyOptionalBigBangHeaders(req, apiKey, rawBodyStr);
    if (!hdrCheck.ok) {
      return res.status(401).json({ error: hdrCheck.error || "bad signature" });
    }

    // Per BigBang docs §3.3: HMAC_SHA256(username + String(amount) + game + game_category + transaction_id, API_KEY)
    const sigBase = String(p.username) + String(p.amount) + String(p.game ?? "") + String(p.game_category ?? "") + String(p.transaction_id);
    const expectedSig = crypto.createHmac("sha256", apiKey).update(sigBase).digest("hex");
    let sigOk = timingSafeHexEqual(expectedSig, providedSig);
    if (!sigOk && xBodySig) {
      const expectedRaw = crypto.createHmac("sha256", apiKey).update(req.rawBody || rawBodyStr).digest("hex");
      if (timingSafeHexEqual(expectedRaw, xBodySig)) sigOk = true;
    }
    if (!sigOk && hdrCheck.ok && req.headers["x-signature"] && req.headers["x-timestamp"] && req.headers["x-nonce"]) {
      sigOk = true;
    }
    if (!sigOk) {
      recordNexusCallbackLog({
        path: req.path,
        provider: "bigbang",
        method: "balance_change",
        username,
        transactionId,
        authMatched: false,
        error: "bad signature"
      });
      return res.status(401).json({ error: "bad signature" });
    }

    // Strictly enforce Sandbox Mode — do not process real-money live callbacks
    if (p.sandbox === false || p.sandbox === "false" || p.sandbox === 0) {
      recordNexusCallbackLog({
        path: req.path,
        provider: "bigbang",
        method: "balance_change",
        username,
        transactionId,
        authMatched: true,
        rejected: "live_mode_disabled"
      });
      return res.status(403).json({ error: "live mode is disabled; sandbox mode only" });
    }

    // Duplicate transaction_id idempotency (§3.5)
    if (bigbangAppliedTxns.has(transactionId)) {
      const prevBal = Number(bigbangAppliedTxns.get(transactionId) || 0);
      return res.status(200).json({
        status: "ok",
        balance: prevBal.toFixed(2),
        Balance: Number(prevBal.toFixed(2)),
        currency: "USD",
        duplicate: true
      });
    }

    const rawAmt = Number(amountRaw);
    if (!Number.isFinite(rawAmt)) {
      return res.status(400).json({ error: "invalid amount" });
    }
    const txnType = String(p.type || p.txn_type || p.action || p.operation || "").toLowerCase().trim();
    const isBet = txnType === "bet" || txnType === "debit" || txnType === "wager" || txnType === "stake" || txnType.includes("bet") || txnType.includes("debit");
    const isWin = txnType === "win" || txnType === "credit" || txnType === "payout" || txnType.includes("win") || txnType.includes("credit") || txnType.includes("payout");

    let deltaUsd = rawAmt;
    if (isBet) {
      deltaUsd = -Math.abs(rawAmt);
    } else if (isWin) {
      deltaUsd = Math.abs(rawAmt);
    } else if (p.bet !== undefined && Number(p.bet) > 0 && rawAmt > 0) {
      deltaUsd = -Math.abs(rawAmt);
    } else if (p.win !== undefined && Number(p.win) > 0 && rawAmt > 0) {
      deltaUsd = Math.abs(rawAmt);
    }

    const out = await withNexusUserLock(`bb_${username}`, async () => {
      if (bigbangAppliedTxns.has(transactionId)) {
        const prevBal = Number(bigbangAppliedTxns.get(transactionId) || 0);
        return {
          statusCode: 200,
          body: { status: "ok", balance: prevBal.toFixed(2), Balance: Number(prevBal.toFixed(2)), currency: "USD", duplicate: true }
        };
      }

      const bdtPerUsd = getBigBangBdtPerUsd();
      const lookupName = username.startsWith("sbx_") ? username.slice(4) : username;
      const user = await resolveNexusUser(lookupName);
      let wallet = bigbangSandboxWallets.get(username) || bigbangSandboxWallets.get(lookupName);
      const walletKey = bigbangSandboxWallets.has(username) ? username : lookupName;

      if (!user.found && !wallet) {
        return {
          statusCode: 404,
          body: { error: "unknown user" }
        };
      }

      const currentUsd = wallet && !user.found
        ? wallet.usdBalance
        : await syncBigBangSandboxWalletFromUser(walletKey, user.balance, bdtPerUsd, user.found);

      const nextUsd = Math.round((currentUsd + deltaUsd) * 100) / 100;
      if (nextUsd < 0) {
        recordNexusCallbackLog({
          path: req.path,
          provider: "bigbang",
          method: "balance_change",
          username,
          game,
          gameCategory,
          transactionId,
          deltaUsd,
          currentUsd,
          authMatched: true,
          rejected: "insufficient balance"
        });
        return {
          statusCode: 400,
          body: { error: "insufficient balance", balance: currentUsd.toFixed(2) }
        };
      }

      const nextBdt = Math.max(0, Math.round((nextUsd * bdtPerUsd) * 100) / 100);
      const updatedWallet: BigBangSandboxWalletRecord = {
        usdBalance: nextUsd,
        lastSeededBdt: Number(nextBdt.toFixed(2)),
        updatedAt: new Date().toISOString()
      };
      bigbangSandboxWallets.set(walletKey, updatedWallet);
      saveBigBangSandboxWallets();

      bigbangAppliedTxns.set(transactionId, nextUsd);
      saveBigBangAppliedTxns();

      // Sync updated BDT balance back into the website local user store, live trackers, and Firestore
      const cleanFallbackUid = lookupName.startsWith("sn_") ? lookupName.slice(3) : lookupName;
      const targetUid = user.uid || cleanFallbackUid;
      const nowIso = new Date().toISOString();
      if (targetUid) {
        const reasonLabel = deltaUsd < 0 ? "গেম বেট" : (deltaUsd > 0 ? "গেম উইন" : "গেম রাউন্ড");
        updateLocalUserBalance(targetUid, nextBdt, 0, true, `${reasonLabel} (${game || gameCategory || "BigBang"})`);
        saveLocalUserStore(targetUid, {
          ...(user.username && !isGenericUid(user.username) ? { username: user.username } : {}),
          balance: nextBdt.toFixed(2),
          _forceBalance: true,
          lastNexusTxAt: Date.now()
        });
        if (onlineUsersTracker.has(targetUid)) {
          const tracker = onlineUsersTracker.get(targetUid);
          if (tracker) tracker.balance = nextBdt.toFixed(2);
        }
        if (targetUid && !isGenericUid(targetUid)) {
          const bbPatch = { balance: nextBdt.toFixed(2), userBalance: nextBdt.toFixed(2), mainBalance: nextBdt.toFixed(2), balanceUpdatedAt: nowIso, lastGameActivity: nowIso };
          safeFirestoreSet("users", targetUid, bbPatch).catch(() => {});
          firestoreRestPatch("users", targetUid, bbPatch, DEFAULT_FS_DB_ID).catch(() => {});
          firestoreRestPatch("users", targetUid, bbPatch, CUSTOM_FS_DB_ID).catch(() => {});
        }
        if (user.uid && user.uid !== targetUid && !isGenericUid(user.uid)) {
          const bbPatch2 = { balance: nextBdt.toFixed(2), userBalance: nextBdt.toFixed(2), mainBalance: nextBdt.toFixed(2), balanceUpdatedAt: nowIso, lastGameActivity: nowIso };
          safeFirestoreSet("users", user.uid, bbPatch2).catch(() => {});
          firestoreRestPatch("users", user.uid, bbPatch2, DEFAULT_FS_DB_ID).catch(() => {});
          firestoreRestPatch("users", user.uid, bbPatch2, CUSTOM_FS_DB_ID).catch(() => {});
        }
      }

      recordNexusCallbackLog({
        path: req.path,
        provider: "bigbang",
        method: "balance_change",
        sandbox: p.sandbox ?? true,
        type: String(p.type || "round"),
        roundEnd: Boolean(p.round_end),
        username,
        game,
        gameCategory,
        transactionId,
        deltaUsd,
        usdBalance: nextUsd,
        bdtBalance: nextBdt
      });

      return {
        statusCode: 200,
        body: { status: "ok", balance: nextUsd.toFixed(2), Balance: Number(nextUsd.toFixed(2)), currency: "USD" }
      };
    });

    return res.status(out.statusCode).json(out.body);
  } catch (err: any) {
    console.error("[BigBang balance_change Error]:", err?.message);
    return res.status(500).json({ error: err?.message || "balance_change failure" });
  }
}

async function handleNexusSeamlessCallback(req: any, res: any) {
  if (req.method === "GET") {
    if (req.query?.username || req.query?.user_token) {
      return handleBigBangUserData(req, res);
    }
    return res.json({
      status: 1,
      code: 7777777,
      msg: "BigBang & Seamless Wallet Endpoint Ready",
      timestamp: new Date().toISOString()
    });
  }

  if (isBigBangBalanceChangeBody(req.body)) {
    return handleBigBangBalanceChange(req, res);
  }

  try {
    const body = req.body || {};
    const cfg = getNexusConfig();
    const timingSafeMatch = (a: string, b: string) => {
      if (!a || !b || a.length !== b.length) return false;
      return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
    };
    const providedAgentCode = String(body.agent_code || "").trim();
    const providedToken = String(body.agent_token || body.token || req.headers["x-agent-token"] || "").trim();
    const providedSecret = String(
      body.agent_secret ||
      body.secret_key ||
      body.agent_secret_key ||
      body.secret ||
      req.headers["x-agent-secret"] ||
      req.headers["x-secret-key"] ||
      ""
    ).trim();

    const agentCodeOk = !providedAgentCode || providedAgentCode === cfg.agentCode;
    const tokenOk = Boolean(cfg.agentToken && timingSafeMatch(providedToken, cfg.agentToken));
    const secretOk = Boolean(cfg.secretKey && timingSafeMatch(providedSecret, cfg.secretKey));

    if (!agentCodeOk || (!tokenOk && !secretOk)) {
      recordNexusCallbackLog({
        path: req.path,
        method: String(body.method || ""),
        userCode: String(body.user_code || ""),
        authMatched: false,
        agentCodeOk,
        hasTokenProvided: Boolean(providedToken),
        hasSecretProvided: Boolean(providedSecret),
        secretConfigured: Boolean(cfg.secretKey)
      });
      return res.status(403).json({ status: 0, code: 7770404, msg: "Invalid agent credentials" });
    }

    const method = String(body.method || "").toLowerCase().trim();
    const userCode = String(body.user_code || body.username || "").trim();

    if (!userCode) {
      return res.status(400).json({ status: 0, code: 7770405, msg: "user_code is required" });
    }

    const user = await resolveNexusUser(userCode);

    if (method === "user_balance" || method === "get_balance" || method === "balance") {
      recordNexusCallbackLog({
        path: req.path,
        method,
        userCode,
        resolvedUid: user.uid,
        authMatched: true,
        userBalance: user.balance
      });
      return res.json({
        status: 1,
        code: 7777777,
        msg: "SUCCESS",
        user_balance: Number(user.balance.toFixed(2))
      });
    }

    if (method === "transaction" || method === "bet_win" || method === "bet" || method === "win") {
      const gameType = String(body.game_type || "").toLowerCase().trim();
      const nested = (gameType && body[gameType] && typeof body[gameType] === "object")
        ? body[gameType]
        : (body.slot && typeof body.slot === "object"
          ? body.slot
          : (body.live && typeof body.live === "object"
            ? body.live
            : (body.sports && typeof body.sports === "object"
              ? body.sports
              : (body.mini && typeof body.mini === "object"
                ? body.mini
                : (body.fish && typeof body.fish === "object" ? body.fish : null)))));

      const txnType = String(nested?.txn_type ?? body.txn_type ?? nested?.type ?? body.type ?? "").toLowerCase().trim();
      const txnId = String(
        nested?.txn_id ??
        nested?.txn_id_v2 ??
        body.txn_id ??
        body.txn_id_v2 ??
        body.transaction_id ??
        ""
      ).trim();
      const providerCode = String(nested?.provider_code ?? nested?.provider ?? body.provider_code ?? "Game").trim();
      const gameCode = String(nested?.game_code ?? nested?.game_id ?? body.game_code ?? "Game").trim();

      if (txnId) {
        if (processedNexusTxnIds.has(txnId)) {
          return res.json({
            status: 1,
            code: 7777777,
            msg: "SUCCESS",
            user_balance: Number(user.balance.toFixed(2))
          });
        }
        const existingTx = getLocalTransactions().find((t: any) => t.id === txnId || t.order_no === txnId);
        if (existingTx) {
          processedNexusTxnIds.add(txnId);
          return res.json({
            status: 1,
            code: 7777777,
            msg: "SUCCESS",
            user_balance: Number(user.balance.toFixed(2))
          });
        }
      }

      const rawBet = Math.max(0, Number(nested?.bet_money ?? nested?.bet ?? body.bet_money ?? body.bet ?? 0) || 0);
      const rawWin = Math.max(0, Number(nested?.win_money ?? nested?.win ?? body.win_money ?? body.win ?? 0) || 0);
      const rawAmt = Math.max(0, Number(nested?.amount ?? body.amount ?? 0) || 0);

      let betAmt = 0;
      let winAmt = 0;
      let refundAmt = 0;

      if (txnType === "debit" || txnType === "bet") {
        betAmt = rawBet > 0 ? rawBet : rawAmt;
      } else if (txnType === "credit" || txnType === "win") {
        winAmt = rawWin > 0 ? rawWin : rawAmt;
      } else if (txnType === "rollback" || txnType === "refund" || txnType === "cancel") {
        refundAmt = rawAmt > 0 ? rawAmt : rawBet;
      } else {
        betAmt = rawBet;
        winAmt = rawWin;
      }

      if (refundAmt === 0 && betAmt > user.balance) {
        recordNexusCallbackLog({
          path: req.path,
          method,
          txnType,
          userCode,
          resolvedUid: user.uid,
          authMatched: true,
          betAmt,
          winAmt,
          rejected: "INSUFFICIENT_USER_FUNDS",
          userBalance: user.balance
        });
        return res.json({
          status: 0,
          code: 7770015,
          msg: "INSUFFICIENT_USER_FUNDS",
          user_balance: Number(user.balance.toFixed(2))
        });
      }

      const netDelta = refundAmt > 0 ? refundAmt : (winAmt - betAmt);
      const newBal = Math.max(0, Number((user.balance + netDelta).toFixed(2)));
      const nowIso = new Date().toISOString();

      if (txnId) processedNexusTxnIds.add(txnId);

      const canPersistAuthoritative = Boolean(user.found || user.balance > 0 || winAmt > 0);
      if (canPersistAuthoritative) {
        updateLocalUserBalance(user.uid, newBal, 0, true, `গেম ব্যালেন্স আপডেট (${providerCode}:${gameCode} বেট:${betAmt} উইন:${winAmt})`);
        saveLocalUserStore(user.uid, {
          ...(user.username && !isGenericUid(user.username) ? { username: user.username } : {}),
          balance: newBal.toFixed(2),
          _forceBalance: true,
          lastNexusTxAt: Date.now()
        });

        if (user.uid && !isGenericUid(user.uid)) {
          if (Date.now() >= firestoreQuotaExceededUntil) {
            const patchBody = {
              balance: newBal.toFixed(2),
              lastGameActivity: nowIso
            };
            firestoreRestPatch("users", user.uid, patchBody, DEFAULT_FS_DB_ID).then((ok) => {
              if (!ok) enqueueFirestoreSync("users", user.uid, patchBody);
            }).catch(() => {});
          } else {
            enqueueFirestoreSync("users", user.uid, { balance: newBal.toFixed(2), lastGameActivity: nowIso });
          }
        }
      } else if (user.uid && !isGenericUid(user.uid) && netDelta !== 0) {
        enqueueFirestoreSync("users", user.uid, { __deltaBalance: netDelta, lastGameActivity: nowIso });
      }

      const txRecordId = txnId || `NEXUS_${Date.now()}`;
      saveLocalTransaction({
        id: txRecordId,
        order_no: txRecordId,
        type: winAmt > betAmt || refundAmt > 0 ? "game_win" : "game_bet",
        uid: user.uid,
        username: user.username,
        amount: Math.abs(netDelta),
        betAmount: betAmt,
        winAmount: winAmt,
        status: "approved",
        credited: true,
        description: `Game ${providerCode} (${gameCode}): Bet ৳${betAmt}, Win ৳${winAmt}`,
        timestamp: nowIso,
        createdAt: nowIso
      });

      recordNexusCallbackLog({
        path: req.path,
        method,
        txnType: txnType || "debit_credit",
        userCode,
        resolvedUid: user.uid,
        authMatched: true,
        betAmt,
        winAmt,
        refundAmt,
        userBalance: newBal
      });

      return res.json({
        status: 1,
        code: 7777777,
        msg: "SUCCESS",
        user_balance: Number(newBal.toFixed(2))
      });
    }

    recordNexusCallbackLog({
      path: req.path,
      method,
      userCode,
      resolvedUid: user.uid,
      authMatched: true,
      userBalance: user.balance
    });
    return res.json({
      status: 1,
      code: 7777777,
      msg: "SUCCESS",
      user_balance: Number(user.balance.toFixed(2))
    });
  } catch (err: any) {
    console.error("[Seamless Callback Error]:", err);
    return res.status(500).json({
      status: 0,
      code: 7770500,
      msg: err?.message || "Internal callback failure"
    });
  }
}

// Official BigBang RGS Seamless Wallet Endpoints (user_data & balance_change)
app.get(["/api/bigbang/user-data", "/api/wallet/user"], handleBigBangUserData);
app.post("/api/bigbang/balance-change", handleBigBangBalanceChange);
app.post(["/api/bigbang/webhook", "/api/nexus/webhook", "/api/webhook"], async (req: any, res: any) => {
  try {
    const rawBody = req.rawBody ? Buffer.from(req.rawBody).toString("utf8") : JSON.stringify(req.body || {});
    const providedSig = String(req.headers["x-webhook-signature"] || req.headers["x-signature"] || "").trim().toLowerCase();
    const webhookSecret = String(process.env.BIGBANG_WEBHOOK_SECRET || getBigBangApiKey()).trim();

    if (!webhookSecret || !providedSig) {
      return res.status(401).json({ error: "signature required" });
    }
    const expectedSig = crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("hex");
    if (!timingSafeHexEqual(expectedSig, providedSig)) {
      return res.status(401).json({ error: "bad signature" });
    }
    const payload = req.body || {};
    const eventType = String(payload.event || payload.type || "webhook.event").trim();
    recordNexusCallbackLog({
      path: req.path,
      provider: "bigbang",
      method: "webhook",
      event: eventType,
      payload
    });
    return res.json({ success: true, status: "ok", event: eventType });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Webhook failure" });
  }
});

// Unified Seamless Wallet Callback Routes
app.all(
  [
    "/api/nexus/callback",
    "/api/nexus/seamless",
    "/api/nexus/endpoint",
    "/api/seamless",
    "/api/nexus-callback",
    "/gold_api",
    "/api/gold_api"
  ],
  handleNexusSeamlessCallback
);

app.post("/api", (req, res, next) => {
  if (isNexusSeamlessBody(req.body)) {
    return handleNexusSeamlessCallback(req, res);
  }
  return next();
});

app.post("/", (req, res, next) => {
  if (isNexusSeamlessBody(req.body)) {
    return handleNexusSeamlessCallback(req, res);
  }
  return next();
});

// Payment Return / Success Page (return / success.php)
app.all(["/return", "/success.php", "/success"], (req, res) => {
  const order_no = req.query.order_no || req.body?.order_no || "";
  return res.redirect(`/?m=1&order_no=${encodeURIComponent(String(order_no))}`);
});

async function startServer() {
  const distPath = path.join(process.cwd(), 'dist');
  const distBackupPath = path.join(process.cwd(), 'dist_backup');

  // Ensure dist directory has all assets
  if (!fs.existsSync(distPath) || !fs.existsSync(path.join(distPath, 'index.html'))) {
    try {
      fs.mkdirSync(distPath, { recursive: true });
      if (fs.existsSync(distBackupPath)) {
        fs.cpSync(distBackupPath, distPath, { recursive: true });
      }
    } catch (e) {}
  }

  const publicPath = path.join(process.cwd(), 'public');

  // Explicit PWA routes BEFORE static middleware so sw.js is never served as immutable
  app.get('/manifest.json', (req, res) => {
    const candidates = [
      path.join(process.cwd(), 'manifest.json'),
      path.join(publicPath, 'manifest.json'),
      path.join(distPath, 'manifest.json')
    ];
    const manifestPath = candidates.find(p => fs.existsSync(p));
    if (!manifestPath) return res.status(404).end();
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    res.sendFile(manifestPath);
  });

  app.get('/sw.js', (req, res) => {
    const candidates = [
      path.join(publicPath, 'sw.js'),
      path.join(process.cwd(), 'sw.js'),
      path.join(distPath, 'sw.js'),
      path.join(distBackupPath, 'sw.js')
    ];
    const swPath = candidates.find(p => fs.existsSync(p));
    if (!swPath) return res.status(404).end();
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    res.setHeader("Service-Worker-Allowed", "/");
    res.sendFile(swPath);
  });

  const staticOptions = {
    maxAge: '7d',
    etag: true,
    lastModified: true,
    setHeaders: (res: any, filePath: string) => {
      if (filePath.endsWith('sw.js')) {
        res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
        res.setHeader("Service-Worker-Allowed", "/");
      } else if (filePath.endsWith('.js') || filePath.endsWith('.mjs')) {
        res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
      } else if (filePath.includes('/assets/') || filePath.endsWith('.css') || filePath.endsWith('.webp') || filePath.endsWith('.png') || filePath.endsWith('.woff2') || filePath.endsWith('.jpg') || filePath.endsWith('.svg')) {
        res.setHeader("Cache-Control", "public, max-age=2592000, stale-while-revalidate=604800, immutable");
      } else {
        res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
      }
    }
  };
  // Security guard BEFORE express.static and vite.middlewares:
  // Block path traversal, dotfiles, backend/config source files, and all /data/* except nexusggr_catalog.json
  app.use((req: any, res: any, next: any) => {
    const rawUrl = String(req.originalUrl || req.url || "");
    let decodedPath = String(req.path || "");
    try { decodedPath = decodeURIComponent(decodedPath); } catch {}
    const lowerUrl = (rawUrl + " " + decodedPath).toLowerCase();

    if (
      decodedPath.includes("..") ||
      rawUrl.includes("..") ||
      rawUrl.toLowerCase().includes("%2e%2e") ||
      /\/\.[^/]/.test(decodedPath)
    ) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }

    if (
      /^\/(server|sms_verifier|gopay_gateway|build|firebase|firestore|package|tsconfig|vite\.config)/i.test(decodedPath) ||
      /\.(ts|tsx|cjs|rules|env|log|sqlite|db|pem|key)(\?.*)?$/i.test(decodedPath) && !decodedPath.startsWith("/src/") && !decodedPath.startsWith("/node_modules/") && !decodedPath.startsWith("/@")
    ) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }

    if (decodedPath.startsWith("/data/")) {
      const cleanName = path.basename(decodedPath);
      if (cleanName !== "nexusggr_catalog.json" || decodedPath !== "/data/nexusggr_catalog.json") {
        return res.status(403).json({ success: false, error: "Forbidden" });
      }
    }

    if (
      lowerUrl.includes("local_users_store") ||
      lowerUrl.includes("transactions_store") ||
      lowerUrl.includes("withdrawals_store") ||
      lowerUrl.includes("affiliate_store") ||
      lowerUrl.includes("bank_accounts_store") ||
      lowerUrl.includes("sms_store") ||
      lowerUrl.includes("firebase-applet-config")
    ) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }

    next();
  });

  // Explicit static route for /data/:filename (restrict strictly to public game catalog)
  app.get('/data/:filename', (req, res, next) => {
    const filename = path.basename(String(req.params.filename || ""));
    if (filename !== "nexusggr_catalog.json") {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }
    const candidates = [
      path.join(process.cwd(), 'data', filename),
      path.join(publicPath, 'data', filename),
      path.join(distPath, 'data', filename)
    ];
    const found = candidates.find(p => fs.existsSync(p));
    if (found) {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "public, max-age=60");
      return res.sendFile(found);
    }
    next();
  });

  if (fs.existsSync(publicPath)) {
    app.use(express.static(publicPath, staticOptions));
  }
  app.use(express.static(distPath, staticOptions));
  if (fs.existsSync(distBackupPath)) {
    app.use(express.static(distBackupPath, staticOptions));
  }

  if (process.env.NODE_ENV !== "production") {
    try {
      const { createServer: createViteServer } = await import("vite");
      const vite = await createViteServer({
        server: { middlewareMode: true, hmr: false },
        appType: "custom",
      });
      app.use(vite.middlewares);
      console.log("[Dev Server] Vite middleware successfully mounted");
    } catch (e: any) {
      console.warn("[Dev Server] Vite middleware notice:", e?.message);
    }
  }

  // Fallback route for static assets
  app.get('/assets/:filename', async (req, res, next) => {
    const filename = String(req.params.filename || "");
    if (!isValidSafeAssetFilename(filename)) {
      return res.status(400).end();
    }
    const safeAssetsRoot = path.resolve(distPath, 'assets');
    const safeBackupRoot = path.resolve(distBackupPath, 'assets');
    const fileInDist = path.resolve(safeAssetsRoot, filename);
    const fileInBackup = path.resolve(safeBackupRoot, filename);
    if (!fileInDist.startsWith(safeAssetsRoot + path.sep) || !fileInBackup.startsWith(safeBackupRoot + path.sep)) {
      return res.status(403).end();
    }

    res.setHeader("Cache-Control", "public, max-age=2592000, stale-while-revalidate=604800, immutable");

    if (fs.existsSync(fileInDist)) {
      return res.sendFile(fileInDist);
    }
    if (fs.existsSync(fileInBackup)) {
      return res.sendFile(fileInBackup);
    }

    // Proxy fallback to sn777.site if asset isn't local
    try {
      const remoteRes = await fetch(`https://sn777.site/assets/${encodeURIComponent(filename)}`);
      if (remoteRes.ok) {
        const buf = Buffer.from(await remoteRes.arrayBuffer());
        try {
          fs.mkdirSync(safeAssetsRoot, { recursive: true });
          fs.writeFileSync(fileInDist, buf);
        } catch (e) {}
        res.setHeader('Content-Type', remoteRes.headers.get('content-type') || 'application/javascript');
        return res.send(buf);
      }
    } catch (e) {}
    
    next();
  });

  // SPA fallback with ultra-fast validation
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/__aistudio') || req.path.startsWith('/api')) {
      return next();
    }
    const candidates = [
      path.join(distPath, 'index.html'),
      path.join(distBackupPath, 'index.html'),
      path.join(process.cwd(), 'index.html')
    ];
    const indexPath = candidates.find(p => fs.existsSync(p));
    if (!indexPath) return res.status(404).send('Not Found');
    res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    res.sendFile(indexPath);
  });

  const server = app.listen(PORT, HOST, () => {
    console.log(`Server running on http://${HOST}:${PORT}`);
    setTimeout(() => {
      try {
        reconcileUncreditedApprovedDeposits();
      } catch (err) {
        console.warn("[Reconciler Safe Catch]:", err);
      }
    }, 3000);
    setTimeout(() => {
      mirrorFirestoreUsersToLocal(500).catch(() => {});
    }, 4500);
    setTimeout(() => {
      flushFirestoreSyncQueue().catch(() => {});
    }, 6000);
  });
  // High-concurrency HTTP keep-alive tuning for reverse proxies / cloud load balancers
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  server.maxRequestsPerSocket = 0;


}

startServer();
