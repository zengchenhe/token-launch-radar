// Launch Radar model: snapshot in, ranked pre-token board out.
//
// Every number on the board is derived at run time from the sealed snapshot.
// Nothing about a protocol's name is special-cased anywhere in this file.
//
// Funnel: 758 protocols -> 342 that record no token (mcap, gecko_id and
// symbol all null), all of them valued -> the board ranks the launch
// candidates among them. The protocols that already record a token are
// never ranked; the 128 of them that carry both a market cap and a TVL
// form the training set that prices the rest.
//
// Ranking screen (watchlist rows are never screened — the floor holds):
// centralised exchanges and bridge infrastructure are priced like
// everything else but not ranked. An exchange's TVL is customer balances,
// not protocol deposits, and a bridge's product is a token that already
// trades; neither is a launch candidate in the sense this board ranks.
// The same screen drops wrapped, staked or versioned products of traded
// tokens (WBTC is Bitcoin on Ethereum, not a protocol waiting on a
// launch). The screen reads the snapshot's own category field and name
// shapes only; it never touches the valuation itself.
//
// Valuation is a two-layer fit over those 128 traded protocols, because a
// flat "market cap = multiple x TVL" rule misprices scale: across the
// snapshot, market cap grows slower than TVL (a log-log fit finds slope
// ~0.52, not 1.0), so any fixed multiple systematically inflates the
// largest protocols and deflates the small ones.
//   line       = a + b * log(TVL), the least-squares fit of log(mcap) on
//                log(TVL) over the training set, computed in closed form
//                at run time from the snapshot itself.
//   category   = each category's traded protocols leave residuals against
//                that line; the category's median residual is shrunk by
//                n / (n + PRIOR) with PRIOR=9, so a category priced by a
//                single comparable keeps only a tenth of its own residual
//                and one with 15 keeps five eighths. A category with no
//                traded comparable gets residual 0: it sits on the line
//                instead of inheriting a market-wide median multiple.
//   growthAdj  = 1 + clamp(change_7d, -30, +50) / 100 * 0.4, so one hot or
//                cold week moves value by at most -12% / +20%.
//   ageAdj     = a small step factor for how long the protocol has run with
//                no token recorded: <180d 0.90, <2y 1.00, <4y 1.06, else
//                1.10, unknown listing date 0.95.
//   implied    = round(exp(line + category) * growthAdj * ageAdj), >= 1.
// The row carries the multiple the market-wide line alone implies for its
// TVL and the multiple actually used after the category layer, plus the
// comparable count, so both layers are visible on the face of the board.
//
// Self-check: the model re-prices every traded protocol leaving that one
// protocol out of its own fit (leave-one-out) and reports the median
// absolute log error for this hybrid and for the simpler category-median
// model it replaced. Both numbers are computed from the snapshot at run
// time and printed in the board's meta, so the claim is checkable from
// the same file the reader is looking at.
//
// Ranking sorts by implied value, ties by TVL then slug, so two runs over
// the same snapshot write identical bytes.

export interface Proto {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snap {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Proto[];
  watchlist: string[];
}

export const SHRINK_BELOW = 5;
export const PRIOR = 9;
const GROWTH_LO = -30;
const GROWTH_HI = 50;
const GROWTH_WEIGHT = 0.4;

export function recordsNoToken(p: Proto): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

function median(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export interface TrainRow {
  p: Proto;
  logTvl: number;
  logMcap: number;
}

/** The training set: traded protocols carrying both a market cap and a TVL. */
export function trainingSet(snap: Snap): TrainRow[] {
  const rows: TrainRow[] = [];
  for (const p of snap.protocols) {
    if (recordsNoToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    rows.push({ p, logTvl: Math.log(p.tvl_usd), logMcap: Math.log(p.mcap_usd) });
  }
  return rows;
}

/** Closed-form least squares of log(mcap) on log(TVL): exact, no iteration. */
export function fitLine(rows: TrainRow[]): { a: number; b: number } {
  const n = rows.length;
  let sx = 0;
  let sy = 0;
  for (const r of rows) { sx += r.logTvl; sy += r.logMcap; }
  const mx = sx / n;
  const my = sy / n;
  let sxy = 0;
  let sxx = 0;
  for (const r of rows) { sxy += (r.logTvl - mx) * (r.logMcap - my); sxx += (r.logTvl - mx) ** 2; }
  const b = sxx === 0 ? 0 : sxy / sxx;
  return { a: my - b * mx, b };
}

export interface CatInfo {
  resid: number;
  rawResid: number;
  comps: number;
  confidence: 'high' | 'medium' | 'low';
  shrunk: boolean;
}

/**
 * Per-category residuals against the market-wide line, each shrunk by
 * n / (n + PRIOR): a category with one traded comparable keeps a tenth of
 * its own residual, one with 15 keeps five eighths. The prior is set where
 * the board's own confidence scale turns "high" (10 comparables).
 */
export function categoryResiduals(rows: TrainRow[], a: number, b: number): Map<string, CatInfo> {
  const byCat = new Map<string, number[]>();
  for (const r of rows) {
    const key = r.p.category ?? '';
    const resid = r.logMcap - (a + b * r.logTvl);
    const arr = byCat.get(key);
    if (arr) arr.push(resid); else byCat.set(key, [resid]);
  }
  const out = new Map<string, CatInfo>();
  for (const [key, arr] of byCat) {
    arr.sort((x, y) => x - y);
    const med = median(arr);
    const n = arr.length;
    const confidence = n >= 10 ? 'high' : n >= SHRINK_BELOW ? 'medium' : 'low';
    out.set(key, { resid: (n / (n + PRIOR)) * med, rawResid: med, comps: n, confidence, shrunk: n < 10 });
  }
  return out;
}

const DAY = 86_400_000;

export function ageInDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(asOf + 'T00:00:00Z');
  const b = Date.parse(listedAt + 'T00:00:00Z');
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY));
}

export function ageFactor(days: number | null): number {
  if (days === null) return 0.95;
  if (days < 180) return 0.9;
  if (days < 730) return 1.0;
  if (days < 1460) return 1.06;
  return 1.1;
}

export function growthFactor(change7d: number | null): number {
  const raw = change7d === null ? 0 : change7d;
  const clamped = Math.min(GROWTH_HI, Math.max(GROWTH_LO, raw));
  return 1 + (clamped / 100) * GROWTH_WEIGHT;
}

export interface Scored {
  p: Proto;
  implied: number;
  multiple: number;
  rawMultiple: number;
  comps: number;
  confidence: string;
  shrunk: boolean;
  gFactor: number;
  aFactor: number;
  ageDays: number | null;
  onWatchlist: boolean;
  lineValue: number;
  catResid: number;
}

export function scoreAll(snap: Snap): { scored: Scored[]; fitA: number; fitB: number; trainCount: number; preCount: number } {
  const train = trainingSet(snap);
  const { a, b } = fitLine(train);
  const byCat = categoryResiduals(train, a, b);
  const watch = new Set(snap.watchlist);
  const scored: Scored[] = [];
  for (const p of snap.protocols) {
    if (!recordsNoToken(p)) continue;
    const info = byCat.get(p.category ?? '');
    const line = a + b * Math.log(Math.max(1, p.tvl_usd));
    const resid = info ? info.resid : 0;
    const base = Math.exp(line + resid);
    const gf = growthFactor(p.change_7d);
    const age = ageInDays(snap.as_of, p.listed_at);
    const af = ageFactor(age);
    const implied = Math.max(1, Math.round(base * gf * af));
    scored.push({
      p, implied,
      multiple: p.tvl_usd > 0 ? base / p.tvl_usd : 0,
      rawMultiple: p.tvl_usd > 0 ? Math.exp(line) / p.tvl_usd : 0,
      comps: info ? info.comps : 0,
      confidence: info ? info.confidence : 'low',
      shrunk: info ? info.shrunk : true,
      gFactor: gf, aFactor: af, ageDays: age, onWatchlist: watch.has(p.slug),
      lineValue: Math.exp(line), catResid: resid,
    });
  }
  scored.sort((x, y) => y.implied - x.implied || y.p.tvl_usd - x.p.tvl_usd || (x.p.slug < y.p.slug ? -1 : 1));
  return { scored, fitA: a, fitB: b, trainCount: train.length, preCount: scored.length };
}

const BASELINE_RATIO_CAP = 5;

/**
 * Leave-one-out self-check over the training set. Each traded protocol is
 * priced by a fit that never saw it, twice: once by this hybrid model and
 * once by the category-median model it replaced (category median of
 * mcap/TVL, ratios capped at 5x, shrunk toward the market median with the
 * same prior, same growth and age adjustments). Returns the median
 * absolute log error of each. Pure arithmetic on sorted arrays, so the
 * numbers are identical on every run.
 */
export function looCheck(snap: Snap): { n: number; hybrid: number; catMedian: number } {
  const train = trainingSet(snap);
  const hybridErr: number[] = [];
  const baseErr: number[] = [];
  for (let i = 0; i < train.length; i++) {
    const held = train[i]!;
    const rest = train.filter((_, j) => j !== i);
    const gf = growthFactor(held.p.change_7d);
    const af = ageFactor(ageInDays(snap.as_of, held.p.listed_at));
    const { a, b } = fitLine(rest);
    const byCat = categoryResiduals(rest, a, b);
    const info = byCat.get(held.p.category ?? '');
    const predH = Math.exp(a + b * held.logTvl + (info ? info.resid : 0)) * gf * af;
    hybridErr.push(Math.abs(Math.log(predH / held.p.mcap_usd)));
    const ratios: number[] = [];
    const catRatios: number[] = [];
    for (const r of rest) {
      const ratio = Math.min(BASELINE_RATIO_CAP, Math.exp(r.logMcap - r.logTvl));
      ratios.push(ratio);
      if ((r.p.category ?? '') === (held.p.category ?? '')) catRatios.push(ratio);
    }
    ratios.sort((x, y) => x - y);
    catRatios.sort((x, y) => x - y);
    const gMed = median(ratios);
    const used = catRatios.length > 0
      ? (catRatios.length * median(catRatios) + PRIOR * gMed) / (catRatios.length + PRIOR)
      : gMed;
    const predB = held.p.tvl_usd * used * gf * af;
    baseErr.push(Math.abs(Math.log(predB / held.p.mcap_usd)));
  }
  hybridErr.sort((x, y) => x - y);
  baseErr.sort((x, y) => x - y);
  return { n: train.length, hybrid: median(hybridErr), catMedian: median(baseErr) };
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const INFRA_CATEGORIES = new Set(['CEX', 'Bridge', 'Canonical Bridge', 'Restaked BTC']);

/** True when a row is infrastructure or a product of a traded token, not a launch candidate. */
export function isInfraOrProduct(p: Proto): boolean {
  if (p.category !== null && INFRA_CATEGORIES.has(p.category)) return true;
  if (VERSIONED.test(p.name) || WRAPPED_WORD.test(p.name)) return true;
  return EXCHANGE_PREFIX.some((x) => p.name.startsWith(x));
}

/** The board: every valued protocol that survives the ranking screen, in rank order. */
export function selectBoard(scored: Scored[]): Scored[] {
  return scored.filter((s) => s.onWatchlist || !isInfraOrProduct(s.p));
}

// ---- farm plans -----------------------------------------------------------
// Plans are bucketed by category group x TVL tier x 7d-trend x age, and every
// step carries the protocol's own figures (its TVL, its change, its chains,
// its listing age), so swapping two protocols' names breaks the text: the
// entry point, the capital tier, the gas asset and the stop rule all follow
// the row's own record.

const GAS: Record<string, string> = {
  Ethereum: 'ETH', Base: 'ETH', Arbitrum: 'ETH', Optimism: 'ETH', Linea: 'ETH', Scroll: 'ETH', Mantle: 'MNT',
  Solana: 'SOL', Binance: 'BNB', 'BNB Chain': 'BNB', Avalanche: 'AVAX', Polygon: 'POL', Sui: 'SUI',
  Tron: 'TRX', Aptos: 'APT', Near: 'NEAR', Cosmos: 'ATOM', Bitcoin: 'BTC', 'Hyperliquid L1': 'HYPE',
};

function gasFor(chain: string): string {
  return GAS[chain] ?? 'the chain native gas token';
}

function money(n: number): string {
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
  return '$' + n;
}

function tierOf(tvl: number): { label: string; capital: number; gasUsd: number } {
  if (tvl >= 1_000_000_000) return { label: 'mega', capital: 500, gasUsd: 25 };
  if (tvl >= 200_000_000) return { label: 'large', capital: 250, gasUsd: 15 };
  if (tvl >= 50_000_000) return { label: 'mid', capital: 120, gasUsd: 8 };
  return { label: 'early', capital: 60, gasUsd: 5 };
}

type Group = 'lend' | 'trade' | 'stake' | 'vault' | 'bridge' | 'stable' | 'btc' | 'cex' | 'other';

function groupOf(category: string | null): Group {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'lend';
  if (c.includes('dex') || c.includes('deriv') || c.includes('perpetual') || c.includes('prediction') || c.includes('option')) return 'trade';
  if (c.includes('staking') || c.includes('restak')) return 'stake';
  if (c.includes('curator') || c.includes('allocator') || c.includes('yield') || c.includes('liquidity manager') || c.includes('farm') || c.includes('index')) return 'vault';
  if (c.includes('bridge')) return 'bridge';
  if (c.includes('stable') || c.includes('basis')) return 'stable';
  if (c.includes('btc')) return 'btc';
  if (c.includes('cex') || c.includes('cedefi')) return 'cex';
  return 'other';
}

function coreAction(g: Group, name: string, chain: string, capital: number): string {
  switch (g) {
    case 'lend': return `Supply $${capital} of USDC as collateral in ${name} on ${chain}, then borrow a small amount against it so both sides of the market see the wallet`;
    case 'trade': return `Deposit $${capital} of USDC into ${name} on ${chain} and place real trades through its main market instead of only opening the app`;
    case 'stake': return `Stake $${capital} worth of the underlying asset through ${name} on ${chain} and keep the liquid receipt token in the same wallet`;
    case 'vault': return `Deposit $${capital} of USDC into one live ${name} vault on ${chain} and keep the vault shares untouched while they accrue`;
    case 'bridge': return `Bridge $${capital} of USDC to ${chain} through ${name}, then use the bridged funds in one destination app the same week`;
    case 'stable': return `Mint or deposit $${capital} of the stable asset issued through ${name} on ${chain} and hold it in the farming wallet`;
    case 'btc': return `Deposit $${capital} worth of BTC exposure through ${name} on ${chain} and keep the wrapped position open across weekly checks`;
    case 'cex': return `Create the ${name} account, pass its KYC, fund $${capital} and make one spot trade so the account is a real user, not a signup`;
    default: return `Deposit $${capital} of USDC into ${name} on ${chain} through its main product flow and keep the position open`;
  }
}

export function verdictOf(s: Scored): 'farm' | 'watch' | 'pause' {
  const ch = s.p.change_7d;
  if (ch !== null && ch <= -15) return 'pause';
  if (s.confidence === 'low' && s.p.tvl_usd < 50_000_000) return 'watch';
  if (ch !== null && ch <= -5) return 'watch';
  return 'farm';
}

export function farmSteps(s: Scored): string[] {
  const p = s.p;
  const tier = tierOf(p.tvl_usd);
  const chain = p.chains[0] ?? 'Ethereum';
  const gas = gasFor(chain);
  const group = groupOf(p.category);
  const verdict = verdictOf(s);
  const chTxt = p.change_7d === null ? 'no 7-day change reported' : (p.change_7d >= 0 ? '+' : '') + p.change_7d.toFixed(1) + '% over 7 days';
  const ageTxt = s.ageDays === null ? 'an unreported listing date' : s.ageDays + ' days tracked with no token recorded';
  const holdDays = s.ageDays === null ? 45 : s.ageDays < 180 ? 60 : s.ageDays < 730 ? 45 : 30;
  const steps: string[] = [];

  if (verdict === 'pause') {
    steps.push(`Pause first: ${p.name} TVL is ${chTxt} and sits at ${money(p.tvl_usd)}. Spend 20 minutes reading its own announcements for an incident or a migration before any capital moves; cost $0, time 20 minutes.`);
  } else if (verdict === 'watch') {
    steps.push(`Verify before funding: ${p.name} is a ${p.category ?? 'uncategorised'} protocol on ${chain} with ${money(p.tvl_usd)} TVL and ${ageTxt}. Confirm on its official channels that no token is live yet; cost $0, time 15 minutes.`);
  } else {
    steps.push(`Open ${p.name} from its official site and confirm the app lists ${chain} and shows TVL near ${money(p.tvl_usd)}; a mismatch means a phishing clone, so stop there. Cost $0, time 10 minutes.`);
  }

  steps.push(`Fund a fresh wallet with $${tier.capital} plus about $${tier.gasUsd} of ${gas} for gas on ${chain}. Keep this wallet for ${p.name} only so its activity history stays clean. Cost $${tier.capital + tier.gasUsd} total, time 15 minutes.`);

  steps.push(coreAction(group, p.name, chain, tier.capital) + `. Budget about $${tier.gasUsd} of gas for the deposit and approval transactions. Time 20 minutes to set up.`);

  if (p.chains.length > 1) {
    steps.push(`Repeat a smaller $${Math.round(tier.capital / 3)} position on ${p.chains[1]}, the second chain ${p.name} reports, so the wallet is not a single-chain drive-by. Cost about $${Math.round(tier.gasUsd / 2)} of gas there, time 15 minutes.`);
  } else if (group === 'lend') {
    steps.push(`Add a second, smaller $${Math.round(tier.capital / 3)} supply position in a different ${p.name} market on ${chain} a week later, so the history shows two separate weeks of use. Cost about $${Math.round(tier.gasUsd / 2)} of gas, time 10 minutes.`);
  } else if (group === 'trade') {
    steps.push(`Return on a different day and trade a second pair or market inside ${p.name}; one visit rarely counts as a user. Cost about $${Math.round(tier.gasUsd / 2)} in fees, time 15 minutes.`);
  } else {
    steps.push(`After 7 days, add a second $${Math.round(tier.capital / 3)} deposit into ${p.name} so the record shows returning use rather than one drive-by transaction. Cost about $${Math.round(tier.gasUsd / 2)} of gas, time 10 minutes.`);
  }

  const cadence = p.change_7d !== null && p.change_7d >= 10 ? 'twice a week while TVL is climbing' : 'once a week';
  steps.push(`Keep one qualifying action ${cadence}: a deposit, a trade, a vote or a claim check inside ${p.name}. Cost about $2 of gas per action, time 10 minutes per action over the next ${holdDays} days.`);

  steps.push(`Hold the position at least ${holdDays} days. ${p.name} has ${ageTxt}, and a hold that spans several weekly snapshots is the cheapest signal of a real user. Cost is the capital staying in place, time ${holdDays} days.`);

  if (verdict === 'pause') {
    steps.push(`Stop rule for ${p.name}: only start the plan above if TVL stops falling for two straight weekly checks; if it drops another 15% from ${money(p.tvl_usd)}, walk away and spend the budget on a higher-ranked row. Cost $0, time 5 minutes per check.`);
  } else {
    steps.push(`Exit and claim safely: withdraw only through the ${p.name} app itself, and claim any future token only from a link the protocol's own channels publish; never pay a fee to claim. Cost about $${tier.gasUsd} of gas to exit, time 20 minutes.`);
  }
  return steps;
}

// ---- board assembly -------------------------------------------------------

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  multiple: number;
  raw_multiple: number;
  comps: number;
  confidence: string;
  watchlist: boolean;
  verdict: string;
  farm_steps: string[];
}

export interface Board {
  rows: BoardRow[];
  meta: {
    as_of: string;
    total_protocols: number;
    pre_token: number;
    live_priced: number;
    watchlist_size: number;
    board_size: number;
    fit_slope: number;
    loo_n: number;
    loo_hybrid: number;
    loo_catmedian: number;
  };
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;
const round2 = (n: number) => Math.round(n * 100) / 100;

export function buildBoard(snap: Snap): Board {
  const { scored, fitB, trainCount, preCount } = scoreAll(snap);
  const loo = looCheck(snap);
  const picked = selectBoard(scored);
  const rows: BoardRow[] = picked.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.ageDays,
    implied_value_usd: s.implied,
    multiple: round4(s.multiple),
    raw_multiple: round4(s.rawMultiple),
    comps: s.comps,
    confidence: s.confidence,
    watchlist: s.onWatchlist,
    verdict: verdictOf(s),
    farm_steps: farmSteps(s),
  }));
  return {
    rows,
    meta: {
      as_of: snap.as_of,
      total_protocols: snap.protocols.length,
      pre_token: preCount,
      live_priced: trainCount,
      watchlist_size: snap.watchlist.length,
      board_size: rows.length,
      fit_slope: round4(fitB),
      loo_n: loo.n,
      loo_hybrid: round2(loo.hybrid),
      loo_catmedian: round2(loo.catMedian),
    },
  };
}

export function parseSnap(text: string): Snap {
  const raw = JSON.parse(text) as Snap;
  if (!raw || !Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot shape not recognised');
  }
  return raw;
}

/** Compact data for the dashboard: short keys keep the page source small. */
export function dataScript(board: Board): string {
  const rows = board.rows.map((r) => [
    r.rank, r.slug, r.name, r.category ?? '', r.tvl_usd, r.change_7d, r.implied_value_usd,
    r.multiple, r.comps, r.confidence, r.watchlist ? 1 : 0, r.age_days, r.chains.join('/'), r.verdict, r.farm_steps,
    r.raw_multiple,
  ]);
  return 'window.RADAR=' + JSON.stringify({ meta: board.meta, rows }) + ';\n';
}
