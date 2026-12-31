import { TA } from './ta.js';

// The markets Assay knows by name. Anything else can be found with search in the desktop app.
const NY = 'America/New_York';
const day24 = { tz: NY, hour: 18 };                    // metals and index futures reopen at 18:00 New York
const fxDay = { tz: NY, hour: 17 };                    // forex turns over at 17:00 New York
const local = (tz) => ({ tz, hour: 24 });              // cash markets use their own calendar day
const metalOpen = ['08:20', NY], usOpen = ['09:30', NY], londonOpen = ['08:00', 'Europe/London'];

// [id, name, digits, Yahoo symbol, what Yahoo's symbol is, MetaTrader name pattern, simulated price, yearly volatility, extras]
const METALS = [
  ['GOLD', 'Gold', 1, 'GC=F', 'COMEX futures', /^(XAUUSD|GOLD)(?!.*(EUR|AUD|GBP|MINI))/i, 3593.7, 0.17],
  ['SILVER', 'Silver', 3, 'SI=F', 'COMEX futures', /^(XAGUSD|SILVER)/i, 42.77, 0.3],
  ['PLATINUM', 'Platinum', 1, 'PL=F', 'NYMEX futures', /^(XPTUSD|PLATINUM)/i, 1462, 0.26],
  ['PALLADIUM', 'Palladium', 1, 'PA=F', 'NYMEX futures', /^(XPDUSD|PALLADIUM)/i, 957, 0.34],
  ['COPPER', 'Copper', 4, 'HG=F', 'COMEX futures', /^(XCUUSD|COPPER)/i, 6.048, 0.24],
].map((x) => [...x, { kind: 'metal', group: 'Metals', roll: day24, open: metalOpen }]);

const INDICES = [
  ['NAS100', 'Nasdaq-100', 2, 'NQ=F', 'CME futures', /^(NAS100|USTEC|US100|USTECH|NDX|NQ100|USATEC|NAS_?100)/i, 27394, 0.21, { roll: day24, open: usOpen }],
  ['US500', 'S&P 500', 2, 'ES=F', 'CME futures', /^(US500|SPX500|SP500|SPX|USA500|S&P500)/i, 7300.25, 0.15, { roll: day24, open: usOpen }],
  ['US30', 'Dow Jones', 0, 'YM=F', 'CBOT futures', /^(US30|DJ30|WS30|DJI30|USA30|WALLSTREET30)/i, 49725, 0.14, { roll: day24, open: usOpen }],
  ['US2000', 'Russell 2000', 1, 'RTY=F', 'CME futures', /^(US2000|RUSS2000|RTY|USSMALL)/i, 2627.6, 0.22, { roll: day24, open: usOpen }],
  ['NDX', 'Nasdaq-100 cash', 2, '^NDX', 'cash index', /^NDX$/i, 27104.13, 0.21, { roll: local(NY), open: usOpen }],
  ['SPX', 'S&P 500 cash', 2, '^GSPC', 'cash index', /^SPX$/i, 7233.55, 0.15, { roll: local(NY), open: usOpen }],
  ['GER40', 'DAX 40', 1, '^GDAXI', 'cash index', /^(GER40|DE40|DAX40|GER30|DE30|DAX)/i, 26585.1, 0.16, { roll: local('Europe/Berlin'), open: ['09:00', 'Europe/Berlin'] }],
  ['UK100', 'FTSE 100', 1, '^FTSE', 'cash index', /^(UK100|FTSE100|FTSE)/i, 10960.3, 0.12, { roll: local('Europe/London'), open: londonOpen }],
  ['EU50', 'Euro Stoxx 50', 1, '^STOXX50E', 'cash index', /^(EU50|STOXX50|EUSTX50|ESTX50|EURO50)/i, 6300.8, 0.15, { roll: local('Europe/Berlin'), open: ['09:00', 'Europe/Berlin'] }],
  ['FRA40', 'CAC 40', 1, '^FCHI', 'cash index', /^(FRA40|FR40|F40|CAC40)/i, 8377.9, 0.15, { roll: local('Europe/Paris'), open: ['09:00', 'Europe/Berlin'] }],
  ['JP225', 'Nikkei 225', 0, '^N225', 'cash index', /^(JP225|JPN225|NIKKEI|NI225|N225)/i, 61060, 0.21, { roll: local('Asia/Tokyo'), open: ['09:00', 'Asia/Tokyo'] }],
  ['HK50', 'Hang Seng', 0, '^HSI', 'cash index', /^(HK50|HSI|HKG50)/i, 22773, 0.24, { roll: local('Asia/Hong_Kong'), open: ['09:30', 'Asia/Hong_Kong'] }],
  ['AUS200', 'ASX 200', 1, '^AXJO', 'cash index', /^(AUS200|ASX200|AU200)/i, 8994.5, 0.12, { roll: local('Australia/Sydney'), open: ['10:00', 'Australia/Sydney'] }],
  ['VIX', 'Volatility index', 2, '^VIX', 'CBOE index', /^(VIX|VOLX|USVIX)/i, 18.51, 0.95, { roll: local(NY), open: usOpen, bounded: true }],
  ['DXY', 'US dollar index', 3, 'DX-Y.NYB', 'ICE index', /^(DXY|USDX|USDINDEX|DX_?)/i, 107.375, 0.07, { roll: day24, open: londonOpen }],
].map((x) => { const y = x.slice(0, 8); return [...y, { kind: 'index', group: 'Indices', ...x[8] }]; });

const NAMES = { EUR: 'Euro', USD: 'US dollar', GBP: 'British pound', JPY: 'Japanese yen', CHF: 'Swiss franc', AUD: 'Australian dollar', CAD: 'Canadian dollar', NZD: 'New Zealand dollar' };
const FX = [
  ['EURUSD', 1.0552], ['GBPUSD', 1.2682], ['USDJPY', 162.885], ['USDCHF', 0.8739], ['AUDUSD', 0.6482], ['USDCAD', 1.4455], ['NZDUSD', 0.5326],
  ['EURGBP', 0.8318], ['EURJPY', 171.818], ['GBPJPY', 206.542], ['AUDJPY', 105.544], ['NZDJPY', 86.715], ['CADJPY', 112.693], ['CHFJPY', 186.38],
  ['EURCHF', 0.9218], ['GBPCHF', 1.108], ['AUDCHF', 0.5662], ['CADCHF', 0.6045], ['NZDCHF', 0.4651], ['EURAUD', 1.6278], ['EURCAD', 1.5246], ['EURNZD', 1.9811],
  ['GBPAUD', 1.9569], ['GBPCAD', 1.8327], ['GBPNZD', 2.3814], ['AUDCAD', 0.9365], ['AUDNZD', 1.2169], ['NZDCAD', 0.7694],
].map(([id, p]) => {
  const a = id.slice(0, 3), b = id.slice(3);
  return [id, `${NAMES[a]} / ${NAMES[b]}`, b === 'JPY' ? 3 : 5, `${id}=X`, 'spot', new RegExp(`^${id}`, 'i'), p, 0.075, { kind: 'fx', group: 'Forex', roll: fxDay, open: londonOpen, label: `${a}/${b}` }];
});

export const MARKETS = [...METALS, ...INDICES, ...FX].map(([id, name, digits, yahoo, yahooKind, mt5, base, vol, extra]) => ({ id, name, digits, yahoo, yahooKind, mt5, base, vol, label: id, ...extra }));
const byId = new Map(MARKETS.map((m) => [m.id, m]));
export const MARKET_GROUPS = ['Metals', 'Indices', 'Forex', 'Other'];
export const DEFAULT_STRIPS = ['GOLD', 'SILVER', 'NAS100', 'US500', 'US30', 'GER40', 'DXY', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'USDCHF'];

// Markets found through search are remembered here: { id, name, yahoo, digits, ... }
export function addMarket(m) {
  if (!byId.has(m.id)) byId.set(m.id, { digits: 2, group: 'Other', kind: 'other', roll: local(m.tz || NY), open: usOpen, base: 100, vol: 0.25, label: m.id, yahooKind: '', ...m });
  return byId.get(m.id);
}
export const market = (id) => byId.get(id) || addMarket({ id, name: id, yahoo: id, mt5name: id });
export const allMarkets = () => [...byId.values()];
export const customMarkets = () => allMarkets().filter((m) => m.custom).map(({ id, name, yahoo, mt5name, digits, tz, label, yahooKind }) => ({ id, name, yahoo, mt5name, digits, tz, label, yahooKind, custom: true }));

// Whether a round-the-clock market should be trading now. Cash markets answer null.
export function onSchedule(m, t) {
  if (!m.roll || m.roll.hour === 24) return null;
  const w = t + TA.tzOffset(NY, t), day = ((Math.floor(w / 86400) + 4) % 7 + 7) % 7, hour = (((w % 86400) + 86400) % 86400) / 3600;
  if (day === 6 || (day === 5 && hour >= 17) || (day === 0 && hour < m.roll.hour)) return false;
  return m.kind === 'fx' || hour < 17 || hour >= 18;
}

export function findMarkets(q) {
  const s = q.trim().toLowerCase().replace(/[\/\s]/g, '');
  if (!s) return allMarkets();
  const score = (m) => {
    const id = m.id.toLowerCase(), name = m.name.toLowerCase().replace(/[\/\s]/g, ''), y = (m.yahoo || '').toLowerCase();
    if (id === s) return 0;
    if (id.startsWith(s)) return 1;
    if (name.startsWith(s)) return 2;
    if (id.includes(s)) return 3;
    if (name.includes(s) || y.startsWith(s) || m.group.toLowerCase().startsWith(s)) return 4;
    return m.mt5?.test?.(s) ? 2 : 9;
  };
  return allMarkets().map((m) => [score(m), m]).filter((x) => x[0] < 9).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}
