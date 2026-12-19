export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const category = (url.searchParams.get("category") || "all").trim();
  const provider = (url.searchParams.get("provider") || "ALL").trim().toUpperCase();
  const query = (url.searchParams.get("q") || "").trim().toLowerCase();
  const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
  const limit = Math.min(240, Math.max(12, parseInt(url.searchParams.get("limit") || "60", 10) || 60));

  let catalog = null;
  try {
    const catReq = new Request(url.origin + "/data/nexusggr_catalog.json");
    const res = env && env.ASSETS ? await env.ASSETS.fetch(catReq) : await fetch(catReq);
    if (res && res.ok) {
      catalog = await res.json();
    }
  } catch (e) {}

  if (!catalog || !Array.isArray(catalog.games)) {
    catalog = { syncedAt: "", providers: [], games: [] };
  }

  const HOT_EXACT_RANK = [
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

  function getHotScore(game) {
    const name = (game.game_name || "").toLowerCase();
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

  function getCrashScore(game) {
    const name = (game.game_name || "").toLowerCase();
    const prov = (game.provider_code || "").toUpperCase();
    const exact = [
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

  function getLiveScore(game) {
    const name = (game.game_name || "").toLowerCase();
    const prov = (game.provider_code || "").toUpperCase();
    const exact = [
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
  function isFishingGame(game) {
    const gt = (game.type || "").toLowerCase();
    if (gt === "fh" || gt === "fishing" || gt === "fish") return true;
    if (gt !== "slot") return false;
    return FISHING_NAME_RE.test(game.game_name || "");
  }

  function getFishingScore(game) {
    const name = (game.game_name || "").toLowerCase();
    const prov = (game.provider_code || "").toUpperCase();
    const exact = [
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
  function isLotteryGame(game) {
    const gt = (game.type || "").toLowerCase();
    if (gt === "lt" || gt === "lottery" || gt === "lotto") return true;
    if (gt !== "slot") return false;
    return LOTTERY_NAME_RE.test(game.game_name || "");
  }

  function getLotteryScore(game) {
    const name = (game.game_name || "").toLowerCase();
    const prov = (game.provider_code || "").toUpperCase();
    const exact = [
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
  function isSportGame(game) {
    const name = game.game_name || "";
    if (SPORT_EXCLUDE_RE.test(name)) return false;
    const gt = (game.type || "").toLowerCase();
    if (gt === "sb" || gt === "sport" || gt === "sports" || gt === "sportsbook") return true;
    if ((game.provider_code || "").toUpperCase() === "KIRON") return true;
    return SPORT_NAME_RE.test(name);
  }

  function getSportScore(game) {
    const name = (game.game_name || "").toLowerCase();
    const prov = (game.provider_code || "").toUpperCase();
    const exact = [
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
    list = list.filter((g) => (g.provider_code || "").toUpperCase() === provider);
  }
  if (query) {
    list = list.filter((g) =>
      (g.game_name || "").toLowerCase().includes(query) ||
      (g.provider_name || "").toLowerCase().includes(query) ||
      (g.provider_code || "").toLowerCase().includes(query) ||
      (g.game_code || "").toLowerCase().includes(query)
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

  return new Response(JSON.stringify({
    success: true,
    syncedAt: catalog.syncedAt,
    total,
    page: safePage,
    limit,
    totalPages,
    hasMore: offset + items.length < total,
    games: items
  }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=60"
    }
  });
}
