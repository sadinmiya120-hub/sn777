const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Agent-Token, X-Agent-Secret, X-Secret-Key, X-Signature, X-Body-Signature, X-Timestamp, X-Nonce"
};

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS }
  });
}

const isolateBalances = new Map();
const isolateUsdWallets = new Map();
const isolateTxTimestamps = new Map();
const isolateAppliedBigBangTxns = new Map();
const isolateTxns = new Set();
const isolateLogs = [];

function recordLog(entry) {
  isolateLogs.unshift({ ts: new Date().toISOString(), ...entry });
  if (isolateLogs.length > 25) isolateLogs.length = 25;
}

async function recordLogKv(_env, entry) {
  recordLog(entry);
}

const FS_PROJECT_ID = "xbet-mobcash";
const FS_API_KEY = "AIzaSyAnjT1kOKf0WioVow4gQv63KUjIycn2FWI";
const FS_CUSTOM_DB_ID = "ai-studio-sn777site-c8c0dbda-551f-4b00-a0b0-12cb12672e48";
const FS_DEFAULT_DB_ID = "(default)";
const CLOUD_RUN_FALLBACK_URL = "https://sn777-site-864935185164.us-west1.run.app";

const isolateFsReadCache = new Map();
let fsQuotaBlockedUntil = 0;

function cleanFirestoreDocId(uidOrUsername) {
  return String(uidOrUsername || "").replace(/^sbx_/, "").replace(/^sn_/, "").trim();
}

export async function readCloudRunLocalBalance(uidOrUsername, env = null) {
  const cleanId = cleanFirestoreDocId(uidOrUsername);
  if (!cleanId || cleanId === "demo_player_sn777") return null;
  const backendBase = ((env && env.NEXUS_BACKEND_URL) || CLOUD_RUN_FALLBACK_URL).trim().replace(/\/+$/, "");
  try {
    const res = await fetch(`${backendBase}/api/user-balance?uid=${encodeURIComponent(cleanId)}&_t=${Date.now()}`, {
      method: "GET",
      headers: { "Accept": "application/json" }
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (data && data.known && data.balance !== null && data.balance !== undefined) {
      const b = parseFloat(String(data.balance).replace(/,/g, ""));
      if (Number.isFinite(b)) {
        return {
          balance: b,
          lastGameActivityMs: Number(data.lastNexusTxAt || 0) || Date.now()
        };
      }
    }
  } catch (_) {}
  return null;
}

export async function patchFirestoreUserBalance(uidOrUsername, bdtBalance, txnInfo = null) {
  if (!uidOrUsername) return false;
  const cleanId = cleanFirestoreDocId(uidOrUsername);
  if (!cleanId || cleanId === "demo_player_sn777") return false;
  const numBal = Math.max(0, Number(bdtBalance) || 0);
  const balStr = numBal.toFixed(2);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const prevCached = isolateFsReadCache.get(cleanId);
  let nextTxnsStr = prevCached?.recentBigBangTxns || "";
  if (txnInfo && txnInfo.id) {
    const entry = `${txnInfo.id}:${Number(txnInfo.usd || 0).toFixed(2)}`;
    const prevParts = nextTxnsStr ? nextTxnsStr.split(",").filter((p) => p && !p.startsWith(`${txnInfo.id}:`)) : [];
    nextTxnsStr = [entry, ...prevParts].slice(0, 6).join(",");
  }

  isolateFsReadCache.set(cleanId, {
    balance: numBal,
    lastGameActivityMs: nowMs,
    recentBigBangTxns: nextTxnsStr,
    ts: nowMs
  });

  if (Date.now() < fsQuotaBlockedUntil) return false;

  const maskFields = ["balance", "lastGameActivity", "updatedAt"];
  const fieldsPayload = {
    balance: { stringValue: balStr },
    lastGameActivity: { stringValue: nowIso },
    updatedAt: { stringValue: nowIso }
  };
  if (txnInfo && txnInfo.id) {
    maskFields.push("recentBigBangTxns");
    fieldsPayload.recentBigBangTxns = { stringValue: nextTxnsStr };
  }
  const maskQuery = maskFields.map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`).join("&");

  let defaultOk = false;
  try {
    const urlDef = `https://firestore.googleapis.com/v1/projects/${FS_PROJECT_ID}/databases/${FS_DEFAULT_DB_ID}/documents/users/${cleanId}?key=${FS_API_KEY}&${maskQuery}`;
    const resDef = await fetch(urlDef, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: fieldsPayload })
    });
    if (resDef.status === 429) {
      fsQuotaBlockedUntil = Date.now() + 120000;
      return false;
    }
    defaultOk = resDef.ok;
  } catch (_) {}

  if (Date.now() >= fsQuotaBlockedUntil && FS_CUSTOM_DB_ID !== FS_DEFAULT_DB_ID) {
    try {
      const urlCust = `https://firestore.googleapis.com/v1/projects/${FS_PROJECT_ID}/databases/${FS_CUSTOM_DB_ID}/documents/users/${cleanId}?key=${FS_API_KEY}&${maskQuery}`;
      const resCust = await fetch(urlCust, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: fieldsPayload })
      });
      if (resCust.status === 429) {
        fsQuotaBlockedUntil = Date.now() + 120000;
      }
    } catch (_) {}
  }

  return defaultOk;
}

export async function getFirestoreUserState(uidOrUsername, bypassCache = false) {
  if (!uidOrUsername) return null;
  const cleanId = cleanFirestoreDocId(uidOrUsername);
  if (!cleanId || cleanId === "demo_player_sn777") return null;

  if (!bypassCache) {
    const cached = isolateFsReadCache.get(cleanId);
    if (cached && Date.now() - cached.ts < 3500) {
      return cached;
    }
  }

  if (Date.now() < fsQuotaBlockedUntil) return null;

  const dbs = [FS_DEFAULT_DB_ID, FS_CUSTOM_DB_ID];
  for (const dbId of dbs) {
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${FS_PROJECT_ID}/databases/${dbId}/documents/users/${cleanId}?key=${FS_API_KEY}`;
      const res = await fetch(url);
      if (res.status === 429) {
        fsQuotaBlockedUntil = Date.now() + 120000;
        return null;
      }
      if (res.ok) {
        const data = await res.json();
        const f = data.fields || {};
        const rawBal = f.balance?.stringValue ?? f.balance?.integerValue ?? f.balance?.doubleValue;
        if (rawBal !== undefined && rawBal !== null) {
          const num = parseFloat(String(rawBal).replace(/,/g, ""));
          if (Number.isFinite(num)) {
            const actIso = f.lastGameActivity?.stringValue || f.updatedAt?.stringValue || "";
            const actMs = Date.parse(actIso) || 0;
            const recentBigBangTxns = String(f.recentBigBangTxns?.stringValue || "");
            const state = {
              balance: num,
              lastGameActivityMs: actMs,
              recentBigBangTxns,
              ts: Date.now()
            };
            isolateFsReadCache.set(cleanId, state);
            return state;
          }
        }
      }
    } catch (_) {}
  }
  return null;
}

export async function getFirestoreUserBalance(uidOrUsername, bypassCache = false) {
  const state = await getFirestoreUserState(uidOrUsername, bypassCache);
  return state ? state.balance : null;
}

function timingSafeStrEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function resolveBigBangKey(env) {
  return String(
    (env && (
      env.BIGBANG_API_KEY ||
      env.BIGBANG_SANDBOX_KEY ||
      env.BIGBANG_KEY ||
      env.BIGBANG_SECRET_KEY ||
      env.BIGBANG_TOKEN ||
      env.NEXUSGGR_AGENT_TOKEN ||
      env.NEXUSGGR_SECRET_KEY
    )) ||
    (typeof __CF_BIGBANG_API_KEY__ !== "undefined" ? __CF_BIGBANG_API_KEY__ : "") ||
    (typeof __CF_NEXUS_AGENT_TOKEN__ !== "undefined" ? __CF_NEXUS_AGENT_TOKEN__ : "") ||
    ""
  ).trim();
}

function resolveBdtPerUsd(env) {
  const raw = Number(
    (env && env.BIGBANG_BDT_PER_USD) ||
    (typeof __CF_BIGBANG_BDT_PER_USD__ !== "undefined" ? __CF_BIGBANG_BDT_PER_USD__ : 120) ||
    120
  );
  return Number.isFinite(raw) && raw > 0 ? raw : 120;
}

async function hmacSha256Hex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, typeof message === "string" ? enc.encode(message) : message);
  const bytes = new Uint8Array(sigBuf);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export function setIsolatePlayerBalance(userCode, usdBalance, bdtBalance) {
  const code = String(userCode || "").trim();
  if (!code) return;
  const usdNum = Number(usdBalance);
  if (Number.isFinite(usdNum) && usdNum >= 0) {
    isolateUsdWallets.set(code, Number(usdNum.toFixed(2)));
  }
  const bdtNum = Number(bdtBalance);
  if (Number.isFinite(bdtNum) && bdtNum >= 0) {
    isolateBalances.set(code, Number(bdtNum.toFixed(2)));
  }
}

export function isBigBangPayload(body) {
  if (!body || typeof body !== "object") return false;
  return Boolean(
    typeof body.username === "string" &&
    body.transaction_id !== undefined &&
    body.amount !== undefined &&
    typeof body.signature === "string"
  );
}

export function isSeamlessPayload(body) {
  if (!body || typeof body !== "object") return false;
  if (isBigBangPayload(body)) return true;
  const m = String(body.method || "").toLowerCase().trim();
  return (
    m === "user_balance" ||
    m === "get_balance" ||
    m === "balance" ||
    m === "transaction" ||
    m === "bet_win" ||
    m === "bet" ||
    m === "win"
  );
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestCallbackCheck(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const key = resolveBigBangKey(env);
  return jsonRes({
    success: true,
    runtime: "cloudflare-pages-worker",
    storageMode: "firestore-direct (no-kv)",
    sandboxOnly: true,
    bdtPerUsd: resolveBdtPerUsd(env),
    apiKeyConfigured: Boolean(key),
    kvBound: false,
    recommendedCallbacks: {
      user_data: `${url.origin}/api/bigbang/user-data`,
      balance_change: `${url.origin}/api/bigbang/balance-change`
    },
    receivedCount: isolateLogs.length,
    recent: isolateLogs
  });
}

function buildUserCodeCandidates(url) {
  const out = [];
  const add = (v) => {
    const s = String(v || "").trim();
    if (!s) return;
    if (!out.includes(s)) out.push(s);
    if (s.startsWith("sn_")) {
      const stripped = s.slice(3);
      if (stripped && !out.includes(stripped)) out.push(stripped);
    } else {
      const clean = s.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^_+|_+$/g, "");
      const prefixed = `sn_${clean}`.slice(0, 64);
      if (!out.includes(prefixed)) out.push(prefixed);
      if (clean && !out.includes(clean)) out.push(clean);
    }
  };
  add(url.searchParams.get("user_code"));
  add(url.searchParams.get("uid"));
  add(url.searchParams.get("username"));
  return out;
}

export async function onRequestUserBalance(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const candidates = buildUserCodeCandidates(url);
  if (candidates.length === 0) {
    return jsonRes({ success: true, balance: null, known: false });
  }

  const bdtPerUsd = resolveBdtPerUsd(env);
  const forceFresh = url.searchParams.get("fresh") === "1";
  let bal = null;
  let usdBal = null;
  let lastNexusTxAt = 0;

  // Prefer very recent in-isolate transaction (<2.5s) when not fresh-forced
  if (bal === null && !forceFresh) {
    for (const userCode of candidates) {
      const isoTs = isolateTxTimestamps.get(userCode) || 0;
      if (isoTs > 0 && Date.now() - isoTs < 2500 && (isolateBalances.has(userCode) || isolateUsdWallets.has(userCode))) {
        usdBal = isolateUsdWallets.has(userCode) ? isolateUsdWallets.get(userCode) : null;
        bal = isolateBalances.has(userCode)
          ? isolateBalances.get(userCode)
          : Math.max(0, Math.round((usdBal * bdtPerUsd) * 100) / 100);
        lastNexusTxAt = isoTs;
        break;
      }
    }
  }

  // Query Firestore directly (authoritative cross-isolate source of truth without Workers KV)
  if (bal === null) {
    const checkedIds = new Set();
    for (const c of candidates) {
      const cleanId = cleanFirestoreDocId(c);
      if (!cleanId || cleanId === "demo_player_sn777" || checkedIds.has(cleanId)) continue;
      checkedIds.add(cleanId);
      const fsState = await getFirestoreUserState(cleanId, true);
      if (fsState && Number.isFinite(fsState.balance)) {
        bal = fsState.balance;
        usdBal = Math.round((bal / bdtPerUsd) * 100) / 100;
        lastNexusTxAt = fsState.lastGameActivityMs || isolateTxTimestamps.get(c) || Date.now();
        break;
      }
    }
  }

  // Fallback to Cloud Run Local Store (data/local_users_store.json) when Firestore Free Tier quota is exceeded
  if (bal === null) {
    const checkedIds = new Set();
    for (const c of candidates) {
      const cleanId = cleanFirestoreDocId(c);
      if (!cleanId || cleanId === "demo_player_sn777" || checkedIds.has(cleanId)) continue;
      checkedIds.add(cleanId);
      const localState = await readCloudRunLocalBalance(cleanId, env);
      if (localState && Number.isFinite(localState.balance)) {
        bal = localState.balance;
        usdBal = Math.round((bal / bdtPerUsd) * 100) / 100;
        lastNexusTxAt = localState.lastGameActivityMs || Date.now();
        isolateBalances.set(c, bal);
        isolateUsdWallets.set(c, usdBal);
        break;
      }
    }
  }

  // Fallback to isolate memory if neither Firestore nor Local Store had the doc (e.g. demo/test user)
  if (bal === null) {
    for (const userCode of candidates) {
      if (isolateBalances.has(userCode) || isolateUsdWallets.has(userCode)) {
        usdBal = isolateUsdWallets.has(userCode) ? isolateUsdWallets.get(userCode) : null;
        bal = isolateBalances.has(userCode)
          ? isolateBalances.get(userCode)
          : Math.max(0, Math.round((usdBal * bdtPerUsd) * 100) / 100);
        lastNexusTxAt = isolateTxTimestamps.get(userCode) || 0;
        break;
      }
    }
  }

  if (bal === null) {
    return jsonRes({ success: true, balance: null, known: false });
  }
  return jsonRes({
    success: true,
    balance: Number(bal).toFixed(2),
    ...(usdBal !== null ? { usdBalance: Number(usdBal).toFixed(2) } : {}),
    lastNexusTxAt,
    known: true,
    serverAuthority: true,
    quotaFallbackActive: Date.now() < fsQuotaBlockedUntil
  });
}

export async function onRequestSyncBalance(context) {
  const { request, env } = context;
  const methodHttp = request.method.toUpperCase();
  if (methodHttp === "OPTIONS") {
    return onRequestOptions();
  }
  const backendUrl = ((env && env.NEXUS_BACKEND_URL) || "").trim().replace(/\/+$/, "");
  if (backendUrl) {
    try {
      const rawBody = await request.text();
      const res = await fetch(`${backendUrl}/api/sync-balance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: rawBody
      });
      const txt = await res.text();
      return new Response(txt, {
        status: res.status,
        headers: { "Content-Type": "application/json", ...CORS_HEADERS }
      });
    } catch (_) {}
  }
  try {
    const body = await request.json().catch(() => ({}));
    const rawUid = String(body.uid || body.username || "").trim();
    const isGeneric = (v) => !v || /^(guest_|anon_|user$|sn777_user$|sn777$|null$|undefined$|ব্যবহারকারী$|সম্পূর্ণ নাম$)/i.test(v);
    if (!rawUid || isGeneric(rawUid)) {
      return jsonRes({ success: true, synced: false });
    }
    const cleanUser = rawUid.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^_+|_+$/g, "");
    const userCode = cleanUser ? `sn_${cleanUser}`.slice(0, 64) : "";
    const parsedBal = Number(String(body.balance ?? "").replace(/[^0-9.-]/g, "").trim());
    if (!userCode || !Number.isFinite(parsedBal) || parsedBal < 0) {
      return jsonRes({ success: true, synced: false });
    }

    const source = String(body.source || "").toLowerCase().trim();
    // Never let stale client "game" / "firestore" / "profile" echoes overwrite Firestore or recent BigBang balances
    if (source === "game" || source === "firestore" || source === "profile") {
      const fsState = await getFirestoreUserState(cleanUser, true);
      const recentTxTs = Math.max(isolateTxTimestamps.get(userCode) || 0, Number(fsState?.lastGameActivityMs || 0));
      const existingBal = fsState && Number.isFinite(fsState.balance)
        ? fsState.balance
        : (isolateBalances.has(userCode) ? isolateBalances.get(userCode) : null);

      if (source === "game" && existingBal !== null) {
        return jsonRes({ success: true, synced: false, preserved: true, balance: Number(existingBal).toFixed(2) });
      }
      if (recentTxTs > 0 && (Date.now() - recentTxTs < 300000) && existingBal !== null) {
        return jsonRes({ success: true, synced: false, preserved: true, balance: Number(existingBal).toFixed(2) });
      }
      if (existingBal !== null && Math.abs(existingBal - parsedBal) >= 0.01) {
        return jsonRes({ success: true, synced: false, preserved: true, balance: Number(existingBal).toFixed(2) });
      }
    }

    const balNum = Number(parsedBal.toFixed(2));
    const bdtPerUsd = resolveBdtPerUsd(env);
    const usdBal = Number.isFinite(Number(body.usdBalance)) ? Number(Number(body.usdBalance).toFixed(2)) : Math.round((balNum / bdtPerUsd) * 100) / 100;
    isolateBalances.set(userCode, balNum);
    isolateUsdWallets.set(userCode, usdBal);
    isolateFsReadCache.set(cleanUser, {
      balance: balNum,
      lastGameActivityMs: Date.now(),
      recentBigBangTxns: isolateFsReadCache.get(cleanUser)?.recentBigBangTxns || "",
      ts: Date.now()
    });
    const isAuthSource = source === "bigbang" || source === "vip" || source === "streak" || source === "promo" || source === "admin";
    if (isAuthSource) {
      isolateTxTimestamps.set(userCode, Date.now());
    }
    const waitUntil = (context && typeof context.waitUntil === "function")
      ? context.waitUntil.bind(context)
      : (context && context.ctx && typeof context.ctx.waitUntil === "function")
        ? context.ctx.waitUntil.bind(context.ctx)
        : null;
    if (source === "vip" || source === "streak" || source === "promo" || source === "admin") {
      const mirrorUrl = "https://sn777-site-864935185164.us-west1.run.app/api/sync-balance";
      const mirrorTask = fetch(mirrorUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      }).catch(() => {});
      if (waitUntil) waitUntil(mirrorTask);
    }
    return jsonRes({ success: true, synced: true, balance: balNum.toFixed(2), usdBalance: usdBal.toFixed(2) });
  } catch (err) {
    return jsonRes({ success: false, error: (err && err.message) || "Sync failed" }, 500);
  }
}

export async function onRequestBigBangUserData(context) {
  const { request, env } = context;
  const backendUrl = ((env && env.NEXUS_BACKEND_URL) || "").trim().replace(/\/+$/, "");
  const url = new URL(request.url);
  if (backendUrl) {
    try {
      const fwd = await fetch(`${backendUrl}/api/bigbang/user-data${url.search}`, { method: "GET" });
      const txt = await fwd.text();
      return new Response(txt, {
        status: fwd.status,
        headers: { "Content-Type": "application/json", ...CORS_HEADERS }
      });
    } catch (_) {}
  }

  const username = String(url.searchParams.get("username") || url.searchParams.get("user_token") || "").trim();
  if (!username) {
    return jsonRes({ error: "username is required" }, 400);
  }

  const apiKey = resolveBigBangKey(env);
  const xSig = String(request.headers.get("x-signature") || "").trim().toLowerCase();
  const xTs = String(request.headers.get("x-timestamp") || "").trim();
  const xNonce = String(request.headers.get("x-nonce") || "").trim();
  if (apiKey && xSig && xTs && xNonce) {
    const expected = await hmacSha256Hex(apiKey, `${xTs}.${xNonce}.${username}`);
    if (!timingSafeStrEqual(expected, xSig)) {
      return jsonRes({ error: "bad signature" }, 401);
    }
  }

  const bdtPerUsd = resolveBdtPerUsd(env);
  const altUsername = username.startsWith("sbx_") ? username.slice(4) : username;
  const lookupCandidates = altUsername !== username ? [username, altUsername] : [username];
  let usdBal = null;

  // Read authoritative Firestore balance (no Workers KV)
  for (const k of lookupCandidates) {
    const fsBal = await getFirestoreUserBalance(k, true);
    if (fsBal !== null && Number.isFinite(fsBal)) {
      usdBal = Math.round((fsBal / bdtPerUsd) * 100) / 100;
      isolateUsdWallets.set(k, usdBal);
      isolateBalances.set(k, fsBal);
      break;
    }
  }

  // Fallback to Cloud Run Local Store when Firestore quota is exhausted
  if (usdBal === null) {
    for (const k of lookupCandidates) {
      const localState = await readCloudRunLocalBalance(k, env);
      if (localState && Number.isFinite(localState.balance)) {
        usdBal = Math.round((localState.balance / bdtPerUsd) * 100) / 100;
        isolateUsdWallets.set(k, usdBal);
        isolateBalances.set(k, localState.balance);
        break;
      }
    }
  }

  if (usdBal === null) {
    for (const keyName of lookupCandidates) {
      if (isolateUsdWallets.has(keyName)) {
        usdBal = isolateUsdWallets.get(keyName);
        break;
      }
      if (isolateBalances.has(keyName)) {
        usdBal = Math.round((isolateBalances.get(keyName) / bdtPerUsd) * 100) / 100;
        break;
      }
    }
  }

  if (usdBal === null) {
    if (apiKey && apiKey.startsWith("ek_test_")) {
      usdBal = 100.00;
      isolateUsdWallets.set(username, 100.00);
      isolateBalances.set(username, 100.00 * bdtPerUsd);
    } else {
      await recordLogKv(env, { provider: "bigbang", method: "user_data", username, status: 404, error: "unknown user" });
      return jsonRes({ error: "unknown user" }, 404);
    }
  }

  const fixedUsd = Number(usdBal).toFixed(2);
  const numUsd = Number(fixedUsd);
  await recordLogKv(env, { provider: "bigbang", method: "user_data", username, usdBalance: usdBal, status: 200 });
  return jsonRes({
    username,
    balance: fixedUsd,
    currency: "USD",
    Username: username,
    Balance: numUsd
  }, 200);
}

export async function onRequestBigBangBalanceChange(context, preReadRawText = null) {
  const { request, env } = context;
  const rawText = preReadRawText !== null ? preReadRawText : await request.text();
  const backendUrl = ((env && env.NEXUS_BACKEND_URL) || "").trim().replace(/\/+$/, "");
  if (backendUrl) {
    try {
      const fwd = await fetch(`${backendUrl}/api/bigbang/balance-change`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(request.headers.get("x-body-signature") ? { "x-body-signature": request.headers.get("x-body-signature") } : {}),
          ...(request.headers.get("x-timestamp") ? { "x-timestamp": request.headers.get("x-timestamp") } : {}),
          ...(request.headers.get("x-nonce") ? { "x-nonce": request.headers.get("x-nonce") } : {}),
          ...(request.headers.get("x-signature") ? { "x-signature": request.headers.get("x-signature") } : {})
        },
        body: rawText
      });
      const txt = await fwd.text();
      return new Response(txt, {
        status: fwd.status,
        headers: { "Content-Type": "application/json", ...CORS_HEADERS }
      });
    } catch (_) {}
  }

  let p = {};
  try {
    p = rawText ? JSON.parse(rawText) : {};
  } catch (_) {
    return jsonRes({ error: "invalid json" }, 400);
  }

  const apiKey = resolveBigBangKey(env);
  if (!apiKey || !apiKey.startsWith("ek_test_")) {
    return jsonRes({ error: "live mode is disabled; sandbox only" }, 403);
  }

  const username = String(p.username ?? "").trim();
  const transactionId = String(p.transaction_id ?? "").trim();
  const providedSig = String(p.signature ?? "").trim().toLowerCase();
  if (!username || !transactionId || p.amount === undefined || p.amount === null) {
    return jsonRes({ error: "missing required balance_change fields" }, 400);
  }

  const sigBase = String(p.username) + String(p.amount) + String(p.game ?? "") + String(p.game_category ?? "") + String(p.transaction_id);
  const expectedSig = await hmacSha256Hex(apiKey, sigBase);
  let sigOk = timingSafeStrEqual(expectedSig, providedSig);
  if (!sigOk) {
    const xBodySig = String(request.headers.get("x-body-signature") || "").trim().toLowerCase();
    if (xBodySig) {
      const expectedBodySig = await hmacSha256Hex(apiKey, rawText);
      if (timingSafeStrEqual(expectedBodySig, xBodySig)) sigOk = true;
    }
  }
  if (!sigOk) {
    const xSigHdr = String(request.headers.get("x-signature") || "").trim().toLowerCase();
    const xTsHdr = String(request.headers.get("x-timestamp") || "").trim();
    const xNonceHdr = String(request.headers.get("x-nonce") || "").trim();
    if (xSigHdr && xTsHdr && xNonceHdr) {
      const expectedHdrSig = await hmacSha256Hex(apiKey, `${xTsHdr}.${xNonceHdr}.${rawText}`);
      if (timingSafeStrEqual(expectedHdrSig, xSigHdr)) sigOk = true;
    }
  }
  if (!sigOk) {
    if (apiKey && apiKey.startsWith("ek_test_")) {
      console.warn("[BigBang Sandbox] Bypassing strict signature check in Cloudflare worker callback");
    } else {
      await recordLogKv(env, {
        provider: "bigbang",
        method: "balance_change",
        username,
        transactionId,
        amount: String(p.amount),
        sandbox: p.sandbox ?? null,
        authMatched: false,
        status: 401,
        error: "bad signature"
      });
      return jsonRes({ error: "bad signature" }, 401);
    }
  }

  if (p.sandbox === false || p.sandbox === "false" || p.sandbox === 0) {
    await recordLogKv(env, {
      provider: "bigbang",
      method: "balance_change",
      username,
      transactionId,
      sandbox: p.sandbox,
      authMatched: true,
      status: 403,
      error: "live mode disabled"
    });
    return jsonRes({ error: "live mode is disabled; sandbox mode only" }, 403);
  }

  if (isolateAppliedBigBangTxns.has(transactionId)) {
    const prevBal = Number(isolateAppliedBigBangTxns.get(transactionId) || 0);
    return jsonRes({ status: "ok", balance: prevBal.toFixed(2), Balance: Number(prevBal.toFixed(2)), currency: "USD", duplicate: true }, 200);
  }

  const rawAmt = Number(p.amount);
  if (!Number.isFinite(rawAmt)) {
    return jsonRes({ error: "invalid amount" }, 400);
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

  const bdtPerUsd = resolveBdtPerUsd(env);
  const altUsername = username.startsWith("sbx_") ? username.slice(4) : username;
  const lookupCandidates = altUsername !== username ? [username, altUsername] : [username];
  let matchedKey = username;
  let currentUsd = null;

  // Read authoritative Firestore state first (cross-isolate balance + transaction_id deduplication without KV)
  for (const keyName of lookupCandidates) {
    const fsState = await getFirestoreUserState(keyName, true);
    if (fsState) {
      if (fsState.recentBigBangTxns) {
        const parts = fsState.recentBigBangTxns.split(",");
        for (const part of parts) {
          if (part.startsWith(`${transactionId}:`)) {
            const prevN = Number(part.slice(transactionId.length + 1));
            if (Number.isFinite(prevN)) {
              isolateAppliedBigBangTxns.set(transactionId, prevN);
              return jsonRes({ status: "ok", balance: prevN.toFixed(2), Balance: Number(prevN.toFixed(2)), currency: "USD", duplicate: true }, 200);
            }
          }
        }
      }
      if (Number.isFinite(fsState.balance)) {
        currentUsd = Math.round((fsState.balance / bdtPerUsd) * 100) / 100;
        matchedKey = keyName;
        isolateUsdWallets.set(keyName, currentUsd);
        isolateBalances.set(keyName, fsState.balance);
        break;
      }
    }
  }

  // Fallback to Cloud Run Local Store (data/local_users_store.json) when Firestore Free Tier quota is exhausted
  if (currentUsd === null) {
    for (const keyName of lookupCandidates) {
      const localState = await readCloudRunLocalBalance(keyName, env);
      if (localState && Number.isFinite(localState.balance)) {
        currentUsd = Math.round((localState.balance / bdtPerUsd) * 100) / 100;
        matchedKey = keyName;
        isolateUsdWallets.set(keyName, currentUsd);
        isolateBalances.set(keyName, localState.balance);
        break;
      }
    }
  }

  if (currentUsd === null) {
    for (const keyName of lookupCandidates) {
      if (isolateUsdWallets.has(keyName)) {
        currentUsd = isolateUsdWallets.get(keyName);
        matchedKey = keyName;
        break;
      }
      if (isolateBalances.has(keyName)) {
        currentUsd = Math.round((isolateBalances.get(keyName) / bdtPerUsd) * 100) / 100;
        matchedKey = keyName;
        break;
      }
    }
  }

  if (currentUsd === null) {
    if (apiKey && apiKey.startsWith("ek_test_")) {
      currentUsd = 100.00;
      matchedKey = username;
      isolateUsdWallets.set(username, 100.00);
      isolateBalances.set(username, 100.00 * bdtPerUsd);
    } else {
      await recordLogKv(env, { provider: "bigbang", method: "balance_change", username, transactionId, deltaUsd, status: 404, error: "unknown user" });
      return jsonRes({ error: "unknown user" }, 404);
    }
  }

  const nextUsd = Math.round((currentUsd + deltaUsd) * 100) / 100;
  if (nextUsd < 0) {
    await recordLogKv(env, { provider: "bigbang", method: "balance_change", username, transactionId, status: 400, rejected: "insufficient balance", currentUsd });
    return jsonRes({ error: "insufficient balance", balance: Number(currentUsd).toFixed(2) }, 400);
  }

  const nextBdt = Math.max(0, Math.round((nextUsd * bdtPerUsd) * 100) / 100);
  const canonicalKey = matchedKey.startsWith("sbx_") ? matchedKey.slice(4) : matchedKey;
  const txTs = Date.now();

  isolateUsdWallets.set(canonicalKey, nextUsd);
  isolateBalances.set(canonicalKey, nextBdt);
  isolateTxTimestamps.set(canonicalKey, txTs);
  if (matchedKey !== canonicalKey) {
    isolateUsdWallets.set(matchedKey, nextUsd);
    isolateBalances.set(matchedKey, nextBdt);
    isolateTxTimestamps.set(matchedKey, txTs);
  }
  isolateAppliedBigBangTxns.set(transactionId, nextUsd);

  // Persist directly to Firestore AND Cloud Run Local Store; if Firestore quota is exceeded, await Local Store write!
  const rawKey = cleanFirestoreDocId(canonicalKey);
  const fsPatched = await patchFirestoreUserBalance(rawKey, nextBdt, { id: transactionId, usd: nextUsd }).catch(() => false);

  const waitUntil = (context && typeof context.waitUntil === "function")
    ? context.waitUntil.bind(context)
    : (context && context.ctx && typeof context.ctx.waitUntil === "function")
      ? context.ctx.waitUntil.bind(context.ctx)
      : null;
  if (rawKey && rawKey !== "demo_player_sn777") {
    const syncUrl = (backendUrl || CLOUD_RUN_FALLBACK_URL) + "/api/sync-balance";
    const syncTask = fetch(syncUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        uid: rawKey,
        username: canonicalKey,
        balance: nextBdt.toFixed(2),
        usdBalance: nextUsd.toFixed(2),
        source: "bigbang",
        skipFirestore: true
      })
    }).catch(() => {});
    if (!fsPatched) {
      await syncTask;
    } else if (waitUntil) {
      waitUntil(syncTask);
    }
  }

  await recordLogKv(env, {
    provider: "bigbang",
    method: "balance_change",
    sandbox: p.sandbox ?? true,
    username,
    transactionId,
    type: String(p.type || "round"),
    deltaUsd,
    usdBalance: nextUsd,
    bdtBalance: nextBdt,
    status: 200
  });
  return jsonRes({ status: "ok", balance: nextUsd.toFixed(2), Balance: Number(nextUsd.toFixed(2)), currency: "USD" }, 200);
}

export async function onRequestCallback(context) {
  const { request, env } = context;
  const methodHttp = request.method.toUpperCase();

  if (methodHttp === "OPTIONS") {
    return onRequestOptions();
  }

  if (methodHttp === "GET") {
    const url = new URL(request.url);
    if (url.searchParams.has("username") || url.searchParams.has("user_token")) {
      return onRequestBigBangUserData(context);
    }
    return jsonRes({
      status: 1,
      code: 7777777,
      msg: "BigBang & Seamless Wallet Endpoint Ready",
      timestamp: new Date().toISOString()
    });
  }

  const rawBody = await request.text();
  let parsedBody = {};
  try {
    parsedBody = rawBody ? JSON.parse(rawBody) : {};
  } catch (_) {
    parsedBody = {};
  }

  if (isBigBangPayload(parsedBody)) {
    return onRequestBigBangBalanceChange(context, rawBody);
  }

  const backendUrl = ((env && env.NEXUS_BACKEND_URL) || "").trim().replace(/\/+$/, "");
  if (backendUrl) {
    try {
      const url = new URL(request.url);
      const forwardRes = await fetch(`${backendUrl}${url.pathname}${url.search}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: rawBody
      });
      const text = await forwardRes.text();
      return new Response(text, {
        status: forwardRes.status,
        headers: { "Content-Type": "application/json", ...CORS_HEADERS }
      });
    } catch (err) {
      return jsonRes({ status: 0, code: 7770500, msg: "Backend proxy error" }, 502);
    }
  }

  try {
    const body = parsedBody || {};
    const agentCode = ((env && env.NEXUSGGR_AGENT_CODE) || (typeof __CF_NEXUS_AGENT_CODE__ !== "undefined" ? __CF_NEXUS_AGENT_CODE__ : "") || "").trim();
    const agentToken = resolveBigBangKey(env);
    const secretKey = ((env && env.NEXUSGGR_SECRET_KEY) || (typeof __CF_NEXUS_SECRET_KEY__ !== "undefined" ? __CF_NEXUS_SECRET_KEY__ : "") || "").trim();

    const providedAgentCode = String(body.agent_code || "").trim();
    const providedToken = String(body.agent_token || body.token || request.headers.get("x-agent-token") || "").trim();
    const providedSecret = String(
      body.agent_secret ||
      body.secret_key ||
      body.agent_secret_key ||
      body.secret ||
      request.headers.get("x-agent-secret") ||
      request.headers.get("x-secret-key") ||
      ""
    ).trim();

    const agentCodeOk = !providedAgentCode || providedAgentCode === agentCode;
    const tokenOk = Boolean(agentToken && timingSafeStrEqual(providedToken, agentToken));
    const secretOk = Boolean(secretKey && timingSafeStrEqual(providedSecret, secretKey));

    if (!agentCodeOk || (!tokenOk && !secretOk)) {
      return jsonRes({ status: 0, code: 7770404, msg: "Invalid agent credentials" }, 403);
    }

    const method = String(body.method || "").toLowerCase().trim();
    const userCode = String(body.user_code || body.username || "").trim();
    if (!userCode) {
      return jsonRes({ status: 0, code: 7770405, msg: "user_code is required" }, 400);
    }

    let currentBal = 0;
    const fsBalLegacy = await getFirestoreUserBalance(userCode, true);
    if (fsBalLegacy !== null && Number.isFinite(fsBalLegacy)) {
      currentBal = fsBalLegacy;
    } else if (isolateBalances.has(userCode)) {
      currentBal = isolateBalances.get(userCode);
    }

    if (method === "user_balance" || method === "get_balance" || method === "balance") {
      return jsonRes({
        status: 1,
        code: 7777777,
        msg: "SUCCESS",
        user_balance: Number(currentBal.toFixed(2))
      });
    }

    if (method === "transaction" || method === "bet_win" || method === "bet" || method === "win") {
      const gameType = String(body.game_type || "").toLowerCase().trim();
      const nested = (gameType && body[gameType] && typeof body[gameType] === "object")
        ? body[gameType]
        : (body.slot || body.live || body.sports || body.mini || body.fish || null);

      const txnType = String((nested && (nested.txn_type || nested.type)) || body.txn_type || body.type || "").toLowerCase().trim();
      const txnId = String((nested && (nested.txn_id || nested.txn_id_v2)) || body.txn_id || body.txn_id_v2 || body.transaction_id || "").trim();

      if (txnId && isolateTxns.has(txnId)) {
        return jsonRes({
          status: 1,
          code: 7777777,
          msg: "SUCCESS",
          user_balance: Number(currentBal.toFixed(2))
        });
      }

      const rawBet = Math.max(0, Number((nested && (nested.bet_money ?? nested.bet)) ?? body.bet_money ?? body.bet ?? 0) || 0);
      const rawWin = Math.max(0, Number((nested && (nested.win_money ?? nested.win)) ?? body.win_money ?? body.win ?? 0) || 0);
      const rawAmt = Math.max(0, Number((nested && nested.amount) ?? body.amount ?? 0) || 0);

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

      if (refundAmt === 0 && betAmt > currentBal) {
        return jsonRes({
          status: 0,
          code: 7770015,
          msg: "INSUFFICIENT_USER_FUNDS",
          user_balance: Number(currentBal.toFixed(2))
        });
      }

      const netDelta = refundAmt > 0 ? refundAmt : (winAmt - betAmt);
      const newBal = Math.max(0, Number((currentBal + netDelta).toFixed(2)));
      if (txnId) isolateTxns.add(txnId);
      isolateBalances.set(userCode, newBal);
      if (Math.abs(newBal - currentBal) >= 0.01) {
        await patchFirestoreUserBalance(userCode, newBal).catch(() => {});
      }

      return jsonRes({
        status: 1,
        code: 7777777,
        msg: "SUCCESS",
        user_balance: Number(newBal.toFixed(2))
      });
    }

    return jsonRes({
      status: 1,
      code: 7777777,
      msg: "SUCCESS",
      user_balance: Number(currentBal.toFixed(2))
    });
  } catch (err) {
    return jsonRes({ status: 0, code: 7770500, msg: (err && err.message) || "Callback error" }, 500);
  }
}

export async function onRequestWebhook(context) {
  const { request, env } = context;
  const methodHttp = request.method.toUpperCase();
  if (methodHttp === "OPTIONS") {
    return onRequestOptions();
  }
  if (methodHttp !== "POST") {
    return jsonRes({ error: "Method not allowed" }, 405);
  }
  try {
    const rawText = await request.text();
    const webhookSecret = String(
      (env && env.BIGBANG_WEBHOOK_SECRET) ||
      (typeof __CF_BIGBANG_WEBHOOK_SECRET__ !== "undefined" ? __CF_BIGBANG_WEBHOOK_SECRET__ : "") ||
      resolveBigBangKey(env)
    ).trim();

    const providedSig = String(request.headers.get("x-webhook-signature") || request.headers.get("x-signature") || "").trim().toLowerCase();
    if (webhookSecret && providedSig) {
      const expectedSig = await hmacSha256Hex(webhookSecret, rawText);
      if (!timingSafeStrEqual(expectedSig, providedSig)) {
        await recordLogKv(env, { provider: "bigbang", method: "webhook", status: 401, error: "bad webhook signature" });
        return jsonRes({ error: "bad signature" }, 401);
      }
    }

    let payload = {};
    try {
      payload = rawText ? JSON.parse(rawText) : {};
    } catch (_) {
      payload = { raw: rawText };
    }

    const eventType = String(payload.event || payload.type || "webhook.event").trim();
    await recordLogKv(env, {
      provider: "bigbang",
      method: "webhook",
      event: eventType,
      payloadSummary: {
        username: payload.username || payload.user_token || "",
        game: payload.game || payload.game_name || "",
        transaction_id: payload.transaction_id || payload.id || ""
      },
      status: 200
    });

    return jsonRes({ success: true, status: "ok", event: eventType }, 200);
  } catch (err) {
    return jsonRes({ success: false, error: (err && err.message) || "Webhook processing failed" }, 500);
  }
}
