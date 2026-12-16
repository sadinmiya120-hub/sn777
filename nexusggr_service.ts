import fs from "fs";
import path from "path";
import https from "https";

export interface NexusProvider {
  id: number;
  code: string;
  name: string;
  type: string;
  categories?: string[];
  logo?: string;
  status: number;
  gameCount: number;
}

export interface NexusGame {
  id: number;
  game_code: string;
  game_name: string;
  provider_code: string;
  provider_name: string;
  type: string;
  banner: string;
  portrait: string;
  landscape: string;
}

export interface NexusCatalog {
  syncedAt: string;
  providers: NexusProvider[];
  games: NexusGame[];
}

const BIGBANG_BASE_URL = "https://api.bigbangcasino.bet/api/v1";
const CATALOG_FILE = path.join(process.cwd(), "data", "nexusggr_catalog.json");
const PUBLIC_CATALOG_FILE = path.join(process.cwd(), "public", "data", "nexusggr_catalog.json");
const DIST_CATALOG_FILE = path.join(process.cwd(), "dist", "data", "nexusggr_catalog.json");

let seamlessModeDetectedUntil = 0;
let memoryCatalog: NexusCatalog | null = null;
let syncInProgress: Promise<NexusCatalog> | null = null;

function loadEnvFromDisk() {
  try {
    const envPath = path.join(process.cwd(), ".env");
    if (!fs.existsSync(envPath)) return;
    const raw = fs.readFileSync(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const k = trimmed.slice(0, eqIdx).trim();
      let v = trimmed.slice(eqIdx + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (k && v) {
        process.env[k] = v;
      }
    }
  } catch (err) {
    console.warn("[BigBang] Failed reading .env:", (err as Error)?.message);
  }
}

export function getBigBangBdtPerUsd(): number {
  loadEnvFromDisk();
  const raw = Number(process.env.BIGBANG_BDT_PER_USD || 120);
  return Number.isFinite(raw) && raw > 0 ? raw : 120;
}

export function isSandboxKey(apiKey: string): boolean {
  return String(apiKey || "").trim().startsWith("ek_test_");
}

export function getBigBangApiKey(): string {
  loadEnvFromDisk();
  const candidates = [
    process.env.BIGBANG_API_KEY,
    process.env.NEXUSGGR_AGENT_TOKEN,
    process.env.NEXUSGGR_SECRET_KEY
  ]
    .map((v) => String(v || "").trim())
    .filter(Boolean);
  const sandboxCandidate = candidates.find((k) => k.startsWith("ek_test_"));
  const key = sandboxCandidate || candidates[0] || "";
  if (!key) {
    throw new Error("BigBang API key is not configured.");
  }
  return key;
}

export function getNexusConfig() {
  loadEnvFromDisk();
  const agentToken = getBigBangApiKey();
  const apiUrl = (process.env.NEXUSGGR_API_URL || BIGBANG_BASE_URL).trim();
  const agentCode = (process.env.NEXUSGGR_AGENT_CODE || "bigbang").trim();
  const secretKey = (process.env.NEXUSGGR_SECRET_KEY || agentToken).trim();

  if (!agentToken) {
    throw new Error("BigBang API server credentials are not configured.");
  }
  return { apiUrl, agentCode, agentToken, secretKey };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getBigBangApi(targetUrl: string, apiKey: string, timeoutMs = 20000): Promise<{ statusCode: number; raw: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      targetUrl,
      {
        method: "GET",
        family: 4,
        headers: {
          "X-API-Key": apiKey,
          "Accept": "application/json",
          "User-Agent": "SN777-Portal/1.0"
        },
        timeout: timeoutMs
      },
      (res) => {
        let raw = "";
        res.on("data", (chunk) => {
          raw += chunk;
        });
        res.on("end", () => {
          resolve({ statusCode: res.statusCode || 200, raw });
        });
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error("BigBang request timed out"));
    });
    req.on("error", reject);
    req.end();
  });
}

function postBigBangApi(targetUrl: string, apiKey: string, payload: Record<string, any>, timeoutMs = 20000): Promise<{ statusCode: number; raw: string }> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = https.request(
      targetUrl,
      {
        method: "POST",
        family: 4,
        headers: {
          "X-API-Key": apiKey,
          "Content-Type": "application/json",
          "Accept": "application/json",
          "User-Agent": "SN777-Portal/1.0",
          "Content-Length": Buffer.byteLength(body)
        },
        timeout: timeoutMs
      },
      (res) => {
        let raw = "";
        res.on("data", (chunk) => {
          raw += chunk;
        });
        res.on("end", () => {
          resolve({ statusCode: res.statusCode || 200, raw });
        });
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error("BigBang launch request timed out"));
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

export async function fetchBigBangAccountStatus(): Promise<{
  ok: boolean;
  keyType?: string;
  status?: string;
  currency?: string;
  creditBalance?: number;
  error?: string;
}> {
  try {
    const apiKey = getBigBangApiKey();
    const res = await getBigBangApi(`${BIGBANG_BASE_URL}/account`, apiKey, 10000);
    const parsed = JSON.parse(res.raw || "{}");
    if (res.statusCode < 400 && parsed?.success && parsed?.data) {
      return {
        ok: true,
        keyType: String(parsed.data.key_type || (isSandboxKey(apiKey) ? "sandbox" : "live")),
        status: String(parsed.data.status || "unknown"),
        currency: String(parsed.data.currency || "USD"),
        creditBalance: Number(parsed.data.credit_balance ?? 0)
      };
    }
    return {
      ok: false,
      error: parsed?.error?.message || parsed?.message || `HTTP ${res.statusCode}`
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Account check failed" };
  }
}

export function getCachedNexusCatalog(forceDiskRefresh = false): NexusCatalog | null {
  if (!forceDiskRefresh && memoryCatalog && memoryCatalog.games.length > 0) {
    return memoryCatalog;
  }
  try {
    for (const filePath of [CATALOG_FILE, PUBLIC_CATALOG_FILE, DIST_CATALOG_FILE]) {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
        if (parsed && Array.isArray(parsed.providers) && Array.isArray(parsed.games) && parsed.games.length > 0) {
          memoryCatalog = parsed;
          return memoryCatalog;
        }
      }
    }
  } catch (err) {
    console.warn("[BigBang] Failed reading cached catalog:", (err as Error)?.message);
  }
  return memoryCatalog && memoryCatalog.games.length > 0 ? memoryCatalog : null;
}

export async function syncNexusCatalog(): Promise<NexusCatalog> {
  if (syncInProgress) return syncInProgress;

  syncInProgress = (async () => {
    const apiKey = getBigBangApiKey();

    // 1. Fetch official Core categories/providers from BigBang API
    const providerMap = new Map<string, { code: string; name: string; logo: string }>();
    for (const ep of [`${BIGBANG_BASE_URL}/providers`, `${BIGBANG_BASE_URL}/categories`]) {
      try {
        const res = await getBigBangApi(ep, apiKey);
        if (res.statusCode < 400) {
          const parsed = JSON.parse(res.raw);
          if (parsed && Array.isArray(parsed.data)) {
            for (const p of parsed.data) {
              if (!p || !p.slug) continue;
              const isPrem = p.premium === true || (p.tier && String(p.tier).toLowerCase() !== "standard");
              const slug = String(p.slug).trim();
              if (isPrem || /(?:ca|rt)$/i.test(slug)) continue;
              const existing = providerMap.get(slug.toLowerCase());
              providerMap.set(slug.toLowerCase(), {
                code: slug,
                name: String(p.name || existing?.name || slug).trim(),
                logo: String(p.logo || existing?.logo || "").trim()
              });
            }
          }
        }
      } catch (e) {
        console.warn("[BigBang] Failed loading provider list from", ep, (e as Error)?.message);
      }
    }

    // 2. Fetch all standard Core games with limit=5000 & offset pagination
    const dedupGames = new Map<string, NexusGame>();
    const dedupTitles = new Set<string>();
    const providerGameCounts = new Map<string, number>();
    const providerCategoryCounts = new Map<string, Map<string, number>>();
    const providerLogos = new Map<string, string>();

    const pageSize = 5000;
    let offset = 0;
    let totalExpected = Infinity;

    while (offset < totalExpected && offset <= 50000) {
      const url = `${BIGBANG_BASE_URL}/games?type=standard&limit=${pageSize}&offset=${offset}`;
      const gameRes = await getBigBangApi(url, apiKey, 30000);
      if (gameRes.statusCode >= 400) {
        if (offset === 0) {
          throw new Error(`BigBang /games returned HTTP ${gameRes.statusCode}`);
        }
        break;
      }

      const parsed = JSON.parse(gameRes.raw || "{}");
      const rawList = Array.isArray(parsed?.data) ? parsed.data : (Array.isArray(parsed) ? parsed : []);
      const pagTotal = Number(parsed?.pagination?.total);
      if (Number.isFinite(pagTotal) && pagTotal > 0) {
        totalExpected = pagTotal;
      }
      if (rawList.length === 0) break;

      for (const g of rawList) {
        const tier = String(g?.tier || "standard").toLowerCase();
        const isPremium = g?.is_premium === true || tier === "premium" || tier === "sports";
        const title = String(g?.title || g?.game_name || "").trim();
        const pCode = String(g?.provider || g?.category || "Unknown").trim();

        // Strictly keep Core standard games; exclude Premium, Sports, (CA), and (RT)
        if (
          isPremium ||
          /\((?:ca|rt)\)/i.test(title) ||
          /(?:ca|rt)$/i.test(pCode)
        ) {
          continue;
        }

        const gId = Number(g?.id || 0);
        const gCode = String(g?.name || gId).trim();
        if (!title || !gId) continue;

        const pLower = pCode.toLowerCase();
        const idKey = String(gId);
        const titleKey = `${pLower}::${title.toLowerCase()}`;
        if (dedupGames.has(idKey) || dedupTitles.has(titleKey)) continue;

        const thumb = String(g?.thumbnail || g?.banner || "").trim();
        const provLogo = String(g?.provider_logo || providerMap.get(pLower)?.logo || "").trim();
        const rawCat = String(g?.game_type || "slot").toLowerCase().trim();
        const category = rawCat === "live" || rawCat === "crash" ? rawCat : "slot";

        if (provLogo && !providerLogos.has(pCode)) {
          providerLogos.set(pCode, provLogo);
        }

        dedupGames.set(idKey, {
          id: gId,
          game_code: gCode,
          game_name: title,
          provider_code: pCode,
          provider_name: providerMap.get(pLower)?.name || String(g?.category_title || pCode).trim(),
          type: category,
          banner: thumb || provLogo,
          portrait: thumb,
          landscape: thumb
        });
        dedupTitles.add(titleKey);

        providerGameCounts.set(pCode, (providerGameCounts.get(pCode) || 0) + 1);
        let catMap = providerCategoryCounts.get(pCode);
        if (!catMap) {
          catMap = new Map<string, number>();
          providerCategoryCounts.set(pCode, catMap);
        }
        catMap.set(category, (catMap.get(category) || 0) + 1);
      }

      offset += rawList.length;
      if (rawList.length < pageSize) break;
      await sleep(100);
    }

    // 3. Build providers list with accurate primary type & all supported categories
    const providersWithCounts: NexusProvider[] = [];
    for (const [pCode, count] of providerGameCounts.entries()) {
      const info = providerMap.get(pCode.toLowerCase());
      const catMap = providerCategoryCounts.get(pCode) || new Map<string, number>();
      const categories = Array.from(catMap.keys());
      let primaryType = "slot";
      let maxCatCount = -1;
      for (const [catName, catCount] of catMap.entries()) {
        if (catCount > maxCatCount) {
          maxCatCount = catCount;
          primaryType = catName;
        }
      }
      providersWithCounts.push({
        id: providersWithCounts.length + 1,
        code: pCode,
        name: info?.name || pCode,
        type: primaryType,
        categories,
        logo: info?.logo || providerLogos.get(pCode) || "",
        status: 1,
        gameCount: count
      });
    }

    // Sort providers alphabetically (keeping featured providers easily accessible)
    providersWithCounts.sort((a, b) => a.name.localeCompare(b.name));

    const catalog: NexusCatalog = {
      syncedAt: new Date().toISOString(),
      providers: providersWithCounts,
      games: Array.from(dedupGames.values())
    };

    if (catalog.games.length === 0) {
      throw new Error("Failed to sync BigBang game catalog (0 games fetched)");
    }

    try {
      const serialized = JSON.stringify(catalog);
      fs.mkdirSync(path.dirname(CATALOG_FILE), { recursive: true });
      fs.writeFileSync(CATALOG_FILE, serialized, "utf8");
      if (fs.existsSync(path.dirname(PUBLIC_CATALOG_FILE))) {
        fs.writeFileSync(PUBLIC_CATALOG_FILE, serialized, "utf8");
      }
      if (fs.existsSync(path.dirname(DIST_CATALOG_FILE))) {
        fs.writeFileSync(DIST_CATALOG_FILE, serialized, "utf8");
      }
    } catch (err) {
      console.warn("[BigBang] Failed saving catalog cache:", (err as Error)?.message);
    }

    memoryCatalog = catalog;
    return catalog;
  })();

  try {
    return await syncInProgress;
  } finally {
    syncInProgress = null;
  }
}

export function isSeamlessAgent(): boolean {
  return Date.now() < seamlessModeDetectedUntil;
}

export async function ensureDemoUser(_userCode: string, _forceCheck = false): Promise<{ created: boolean; seamless: boolean; initialBalance: number | null; error?: string }> {
  seamlessModeDetectedUntil = Date.now() + 60000;
  return { created: true, seamless: true, initialBalance: null };
}

export async function getNexusUserBalance(_userCode: string): Promise<{ mode: "seamless" | "transfer"; balance: number | null; agentBalance: number | null; totalDebit: number; totalCredit: number; validUser: boolean; authError?: boolean; error?: string }> {
  return { mode: "seamless", balance: null, agentBalance: null, totalDebit: 0, totalCredit: 0, validUser: true };
}

export async function transferSyncToNexus(
  _userCode: string,
  _targetBalance: number
): Promise<{
  mode: "seamless" | "transfer";
  balance: number | null;
  curBalBefore?: number;
  reservedBalance: number;
  capped: boolean;
  depositOk: boolean;
  totalDebit: number;
  error?: string;
}> {
  return { mode: "seamless", balance: null, reservedBalance: 0, capped: false, depositOk: true, totalDebit: 0 };
}

export async function transferPullFromNexus(_userCode: string, _withdrawAll = false): Promise<{ mode: "seamless" | "transfer"; balance: number | null; totalDebit: number; validUser: boolean }> {
  return { mode: "seamless", balance: null, totalDebit: 0, validUser: true };
}

export async function launchNexusGame(params: {
  userCode?: string;
  providerCode: string;
  gameCode?: string;
  lang?: string;
  lobbyUrl?: string;
  gameId?: number | string;
}): Promise<{ success: boolean; launch_url: string; provider_code: string; game_code: string; game_id: number; session_id?: string; sandbox: boolean }> {
  const apiKey = getBigBangApiKey();
  const sandbox = isSandboxKey(apiKey);
  if (!sandbox) {
    throw new Error("Sandbox mode only is active; Live API keys are disabled.");
  }

  const providerCode = String(params.providerCode || "").trim();
  const provUpper = providerCode.toUpperCase();
  const gameCode = String(params.gameCode ?? "").trim();

  const rawUser = String(params.userCode || "demo_player_sn777")
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .slice(0, 64);
  const safeUserCode = rawUser.length >= 3 ? rawUser : "demo_player_sn777";

  let gameId = params.gameId !== undefined && params.gameId !== null && params.gameId !== ""
    ? Number(params.gameId)
    : NaN;
  if (!Number.isFinite(gameId) && /^\d+$/.test(gameCode)) {
    gameId = Number(gameCode);
  }

  if (!Number.isFinite(gameId) || gameId <= 0) {
    const catalog = getCachedNexusCatalog();
    if (catalog && Array.isArray(catalog.games)) {
      const codeLower = gameCode.toLowerCase();
      // 1. Match provider + game_code / id / title
      let found = catalog.games.find((g) => {
        const sameProv = !provUpper || g.provider_code.toUpperCase() === provUpper;
        return sameProv && (
          String(g.id) === gameCode ||
          g.game_code.toLowerCase() === codeLower ||
          g.game_name.toLowerCase() === codeLower
        );
      });
      // 2. Fallback across providers if provider slug differed
      if (!found && codeLower) {
        found = catalog.games.find((g) =>
          String(g.id) === gameCode ||
          g.game_code.toLowerCase() === codeLower ||
          g.game_name.toLowerCase() === codeLower
        );
      }
      if (found) {
        gameId = found.id;
      }
    }
  }

  if (!Number.isFinite(gameId) || gameId <= 0) {
    throw new Error("Game ID not found in BigBang Core catalog.");
  }

  const rawLang = String(params.lang || "en").trim().toLowerCase();
  const safeLang = rawLang === "bn" ? "en" : (rawLang || "en");

  const payload: Record<string, any> = {
    game_id: Math.trunc(gameId),
    user_token: safeUserCode,
    language: safeLang
  };
  if (params.lobbyUrl && /^https?:\/\//i.test(params.lobbyUrl)) {
    payload.return_url = params.lobbyUrl;
  }

  const res = await postBigBangApi(`${BIGBANG_BASE_URL}/games/launch`, apiKey, payload, 20000);
  let json: any = null;
  try {
    json = JSON.parse(res.raw || "{}");
  } catch {
    throw new Error(`Invalid JSON response from BigBang launch API (HTTP ${res.statusCode})`);
  }

  if (res.statusCode >= 400 || !json?.success) {
    const errMsg = json?.error?.message || json?.message || json?.msg || `BigBang launch HTTP ${res.statusCode}`;
    throw new Error(`BigBang (${res.statusCode}): ${errMsg}`);
  }

  const launchUrl = json?.game_url || json?.launch_url || json?.url || json?.data?.game_url;
  if (!launchUrl) {
    throw new Error("BigBang launch response did not contain a game_url.");
  }

  return {
    success: true,
    launch_url: String(launchUrl),
    provider_code: provUpper,
    game_code: String(json?.game_name || gameCode || gameId),
    game_id: Number(json?.game_id || gameId),
    session_id: json?.session_id ? String(json.session_id) : undefined,
    sandbox
  };
}
