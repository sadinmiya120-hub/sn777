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
const isolateAppliedBigBangTxns = new Map();
const isolateTxns = new Set();
const isolateLogs = [];

function recordLog(entry) {
  isolateLogs.unshift({ ts: new Date().toISOString(), ...entry });
  if (isolateLogs.length > 25) isolateLogs.length = 25;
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
    sandboxOnly: true,
    bdtPerUsd: resolveBdtPerUsd(env),
    apiKeyConfigured: Boolean(key),
    recommendedCallbacks: {
      user_data: `${url.origin}/api/bigbang/user-data`,
      balance_change: `${url.origin}/api/bigbang/balance-change`
    },
    receivedCount: isolateLogs.length,
    recent: isolateLogs
  });
}

export async function onRequestUserBalance(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const uid = String(url.searchParams.get("uid") || url.searchParams.get("username") || "").trim();
  if (!uid) {
    return jsonRes({ success: true, balance: null, known: false });
  }
  const cleanUser = uid.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^_+|_+$/g, "");
  const userCode = cleanUser ? `sn_${cleanUser}`.slice(0, 64) : "";
  if (!userCode) {
    return jsonRes({ success: true, balance: null, known: false });
  }
  let bal = null;
  if (env && env.NEXUS_KV) {
    const kvVal = await env.NEXUS_KV.get(`bal:${userCode}`).catch(() => null);
    if (kvVal !== null && Number.isFinite(Number(kvVal))) {
      bal = Number(kvVal);
    }
  } else if (isolateBalances.has(userCode)) {
    bal = isolateBalances.get(userCode);
  }
  if (bal === null) {
    return jsonRes({ success: true, balance: null, known: false });
  }
  return jsonRes({
    success: true,
    balance: Number(bal).toFixed(2),
    known: true,
    serverAuthority: true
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
    const balNum = Number(parsedBal.toFixed(2));
    const bdtPerUsd = resolveBdtPerUsd(env);
    const usdBal = Math.round((balNum / bdtPerUsd) * 100) / 100;
    isolateBalances.set(userCode, balNum);
    isolateUsdWallets.set(userCode, usdBal);
    if (env && env.NEXUS_KV) {
      await env.NEXUS_KV.put(`bal:${userCode}`, balNum.toFixed(2)).catch(() => {});
      await env.NEXUS_KV.put(`bb_usd:${userCode}`, usdBal.toFixed(2)).catch(() => {});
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

  for (const keyName of lookupCandidates) {
    if (env && env.NEXUS_KV) {
      const kvUsd = await env.NEXUS_KV.get(`bb_usd:${keyName}`).catch(() => null);
      if (kvUsd !== null && Number.isFinite(Number(kvUsd))) {
        usdBal = Number(kvUsd);
        break;
      }
      const kvBdt = await env.NEXUS_KV.get(`bal:${keyName}`).catch(() => null);
      if (kvBdt !== null && Number.isFinite(Number(kvBdt))) {
        usdBal = Math.round((Number(kvBdt) / bdtPerUsd) * 100) / 100;
        break;
      }
    }
    if (isolateUsdWallets.has(keyName)) {
      usdBal = isolateUsdWallets.get(keyName);
      break;
    }
    if (isolateBalances.has(keyName)) {
      usdBal = Math.round((isolateBalances.get(keyName) / bdtPerUsd) * 100) / 100;
      break;
    }
  }

  if (usdBal === null) {
    recordLog({ provider: "bigbang", method: "user_data", username, status: 404 });
    return jsonRes({ error: "unknown user" }, 404);
  }

  const fixedUsd = Number(usdBal).toFixed(2);
  const numUsd = Number(fixedUsd);
  recordLog({ provider: "bigbang", method: "user_data", username, usdBalance: usdBal });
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
  if (!timingSafeStrEqual(expectedSig, providedSig)) {
    recordLog({ provider: "bigbang", method: "balance_change", username, transactionId, authMatched: false });
    return jsonRes({ error: "bad signature" }, 401);
  }

  if (p.sandbox !== true) {
    return jsonRes({ error: "live mode is disabled; sandbox mode only" }, 403);
  }

  if (isolateAppliedBigBangTxns.has(transactionId)) {
    const prevBal = Number(isolateAppliedBigBangTxns.get(transactionId) || 0);
    return jsonRes({ status: "ok", balance: prevBal.toFixed(2), currency: "USD", duplicate: true }, 200);
  }
  if (env && env.NEXUS_KV) {
    const kvTxn = await env.NEXUS_KV.get(`bb_txn:${transactionId}`).catch(() => null);
    if (kvTxn !== null && Number.isFinite(Number(kvTxn))) {
      return jsonRes({ status: "ok", balance: Number(kvTxn).toFixed(2), currency: "USD", duplicate: true }, 200);
    }
  }

  const deltaUsd = Number(p.amount);
  if (!Number.isFinite(deltaUsd)) {
    return jsonRes({ error: "invalid amount" }, 400);
  }

  const bdtPerUsd = resolveBdtPerUsd(env);
  const altUsername = username.startsWith("sbx_") ? username.slice(4) : username;
  const lookupCandidates = altUsername !== username ? [username, altUsername] : [username];
  let matchedKey = username;
  let currentUsd = null;
  for (const keyName of lookupCandidates) {
    if (env && env.NEXUS_KV) {
      const kvUsd = await env.NEXUS_KV.get(`bb_usd:${keyName}`).catch(() => null);
      if (kvUsd !== null && Number.isFinite(Number(kvUsd))) {
        currentUsd = Number(kvUsd);
        matchedKey = keyName;
        break;
      }
      const kvBdt = await env.NEXUS_KV.get(`bal:${keyName}`).catch(() => null);
      if (kvBdt !== null && Number.isFinite(Number(kvBdt))) {
        currentUsd = Math.round((Number(kvBdt) / bdtPerUsd) * 100) / 100;
        matchedKey = keyName;
        break;
      }
    }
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

  if (currentUsd === null) {
    return jsonRes({ error: "unknown user" }, 404);
  }

  const nextUsd = Math.round((currentUsd + deltaUsd) * 100) / 100;
  if (nextUsd < 0) {
    recordLog({ provider: "bigbang", method: "balance_change", username, transactionId, rejected: "insufficient balance", currentUsd });
    return jsonRes({ error: "insufficient balance", balance: Number(currentUsd).toFixed(2) }, 400);
  }

  isolateUsdWallets.set(matchedKey, nextUsd);
  isolateAppliedBigBangTxns.set(transactionId, nextUsd);
  if (env && env.NEXUS_KV) {
    await env.NEXUS_KV.put(`bb_usd:${matchedKey}`, nextUsd.toFixed(2)).catch(() => {});
    await env.NEXUS_KV.put(`bb_txn:${transactionId}`, nextUsd.toFixed(2), { expirationTtl: 86400 }).catch(() => {});
  }

  recordLog({ provider: "bigbang", method: "balance_change", sandbox: true, username, transactionId, deltaUsd, usdBalance: nextUsd });
  return jsonRes({ status: "ok", balance: nextUsd.toFixed(2), currency: "USD" }, 200);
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
    if (env && env.NEXUS_KV) {
      const kvVal = await env.NEXUS_KV.get(`bal:${userCode}`).catch(() => null);
      if (kvVal !== null && Number.isFinite(Number(kvVal))) {
        currentBal = Number(kvVal);
      }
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
      if (env && env.NEXUS_KV) {
        await env.NEXUS_KV.put(`bal:${userCode}`, newBal.toFixed(2)).catch(() => {});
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
