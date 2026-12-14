// Rapprochement des noms d'équipes entre sources (Winamax, Betclic, Unibet, API-Football).
// Module pur (sans réseau) pour pouvoir le tester.
const ALIASES: Record<string, string> = {
  "psg": "paris saint germain",
  "paris sg": "paris saint germain",
  "om": "marseille",
  "ol": "lyon",
  "losc": "lille",
  "asse": "saint etienne",
  "st etienne": "saint etienne",
  "man city": "manchester city",
  "man utd": "manchester united",
  "man united": "manchester united",
  "manchester utd": "manchester united",
  "spurs": "tottenham",
  "wolves": "wolverhampton",
  "barcelone": "barcelona",
  "barca": "barcelona",
  "atletico": "atletico madrid",
  "atl madrid": "atletico madrid",
  "seville": "sevilla",
  "betis": "real betis",
  "naples": "napoli",
  "milan ac": "milan",
  "ac milan": "milan",
  "inter milan": "inter",
  "rome": "roma",
  "as rome": "roma",
  "turin": "torino",
  "genes": "genoa",
  "lazio rome": "lazio",
  "bayern munich": "bayern munchen",
  "bayern": "bayern munchen",
  "dortmund": "borussia dortmund",
  "monchengladbach": "borussia monchengladbach",
  "gladbach": "borussia monchengladbach",
  "leverkusen": "bayer leverkusen",
  "cologne": "koln",
  "breme": "werder bremen",
  "francfort": "eintracht frankfurt",
  "mayence": "mainz",
  "lisbonne": "sporting cp",
  "benfica lisbonne": "benfica",
  "porto": "fc porto",
  "bruges": "club brugge",
  "anderlecht": "anderlecht",
  "ajax amsterdam": "ajax",
  "psv": "psv eindhoven",
  "angleterre": "england",
  "allemagne": "germany",
  "espagne": "spain",
  "italie": "italy",
  "belgique": "belgium",
  "pays bas": "netherlands",
  "suisse": "switzerland",
  "bresil": "brazil",
  "argentine": "argentina",
  "etats unis": "usa",
  "maroc": "morocco",
  "algerie": "algeria",
  "tunisie": "tunisia",
  "croatie": "croatia",
  "ecosse": "scotland",
  "irlande": "ireland",
  "pays de galles": "wales",
  "danemark": "denmark",
  "suede": "sweden",
  "norvege": "norway",
  "autriche": "austria",
  "pologne": "poland",
  "turquie": "turkey",
  "grece": "greece",
  "senegal": "senegal",
  "cote d ivoire": "ivory coast",
  "japon": "japan",
  "coree du sud": "south korea",
  "mexique": "mexico",
  "colombie": "colombia",
  "uruguay": "uruguay",
  "juventus turin": "juventus",
  "fc barcelone": "barcelona",
  "real madrid cf": "real madrid",
  "olympique lyonnais": "lyon",
  "olympique de marseille": "marseille",
  "nottingham forest": "nottingham",
  "nott m forest": "nottingham",
  "newcastle united": "newcastle",
  "west ham united": "west ham",
  "brighton hove": "brighton",
  "athletic bilbao": "athletic club",
  "bilbao": "athletic club",
  "celta vigo": "celta",
  "fc seville": "sevilla",
  "ath bilbao": "athletic club",
  "athletic": "athletic club",
  "betis seville": "real betis",
  "real betis seville": "real betis",
  "cadix": "cadiz",
  "carthagene": "cartagena",
  "grenade": "granada",
  "racing santander": "santander",
  "majorque": "mallorca",
  "saragosse": "zaragoza",
  "valence": "valencia",
  "la corogne": "deportivo",
  "deportivo la coruna": "deportivo",
  "espanyol barcelone": "espanyol",
};

const STOPWORDS = new Set([
  "fc", "cf", "sc", "ac", "as", "afc", "ssc", "us", "rc", "ogc", "sco", "sv", "vfb", "vfl", "tsg", "fsv",
  "stade", "olympique", "de", "la", "le", "les", "club", "calcio", "1", "04", "05", "1899", "1846", "1909",
  "hotspur", "albion", "and", "cd", "ud", "sd", "rcd", "ca", "sl", "fk", "nk", "bk", "if", "aj", "aja", "esp",
]);

export function normalizeTeam(name: string): string {
  let s = (name ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (ALIASES[s]) s = ALIASES[s];
  const tokens = s.split(" ").filter((t) => t && !STOPWORDS.has(t));
  const joined = tokens.join(" ");
  return ALIASES[joined] ?? joined;
}

export function similarity(a: string, b: string): number {
  const na = normalizeTeam(a);
  const nb = normalizeTeam(b);
  if (!na || !nb) return 0;
  if (na === nb || na.replace(/ /g, "") === nb.replace(/ /g, "")) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.9;
  const ta = new Set(na.split(" "));
  const tb = new Set(nb.split(" "));
  let inter = 0;
  for (const t of ta) {
    if (tb.has(t)) inter++;
    else if (t.length >= 4 && [...tb].some((u) => u.length >= 4 && (u.startsWith(t) || t.startsWith(u)))) inter += 0.8;
  }
  return inter / Math.max(ta.size, tb.size);
}


// Équipe réserve, jeunes ou féminine : à ne pas confondre avec l'équipe première
const VARIANTS = new Set(["b", "ii", "f", "fem", "w", "women", "u17", "u19", "u20", "u21", "u23", "reserves", "res"]);
export function variantOf(name: string): string {
  return (name ?? "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ").split(" ").filter((t) => VARIANTS.has(t)).sort().join(" ");
}
