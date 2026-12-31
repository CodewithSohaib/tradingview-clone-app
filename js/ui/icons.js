// Line icons on a 24-unit grid, drawn for this app.
const P = {
  cursor: 'M6 3.5v15l4-4 2.6 6 2.6-1.1-2.6-5.9h5.6z',
  trend: 'M5 18.5 19 5.5M3.2 18.5a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0M17.2 5.5a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0',
  ray: 'M6 17 21 4M4 18.5a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0M11 12.7h.01',
  extended: 'M3 20 21 4M8.6 14.2a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 1 0-2.8 0M13.4 9.8a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 1 0-2.8 0',
  arrow: 'M5 19 18.5 5.5M10 5h9v9',
  hline: 'M3 12h18M10.2 12a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0',
  hray: 'M8 12h13M4 12a1.8 1.8 0 1 0 3.6 0A1.8 1.8 0 1 0 4 12',
  vline: 'M12 3v18M10.2 12a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0',
  cross: 'M3 12h18M12 3v18',
  channel: 'M3 14 17 4M7 20 21 10M6.5 16.2 17.8 8',
  pitchfork: 'M4 19 20 5M9 5.5l5.5 6M9 5.5 13 2M14.5 17.5 21 12M14.5 17.5 9 12',
  fib: 'M4 4h16M4 9.5h16M4 13.5h16M4 20h16M7 20 17 4',
  fibext: 'M4 3.5h16M4 9h16M4 14h10M5 20.5l5-6.5 4 3 5-9',
  rect: 'M4 6.5h16v11H4z',
  ellipse: 'M3 12c0-3.6 4-6 9-6s9 2.4 9 6-4 6-9 6-9-2.4-9-6z',
  triangle: 'M12 5 21 19H3z',
  path: 'M4 18 9 8l5 6 6-9',
  brush: 'M4 19c2.5.5 4.5-.3 4.5-2.7S7 13 5.500 14.300 5.500 18 4 19zM8.500 14 18 4.500c1-.9 2.400.5 1.500 1.500L10 15.500',
  text: 'M5 6V4.500h14V6M12 4.500v15M9 19.500h6',
  long: 'M4 4h16v9H4zM4 13h16v6H4zM12 11V6.500M9.800 8.500 12 6.200l2.200 2.300',
  short: 'M4 5h16v6H4zM4 11h16v9H4zM12 13v4.500M9.800 15.500 12 17.800l2.200-2.300',
  measure: 'M3.500 15.500 15.500 3.500l5 5-12 12zM7 12l2 2M10 9l2.500 2.500M13 6l2 2',
  magnet: 'M5 4h4v8a3 3 0 0 0 6 0V4h4v8a7 7 0 0 1-14 0zM5 8h4M15 8h4',
  lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3',
  unlock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 6.700-1.400',
  eye: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM9.200 12a2.800 2.800 0 1 0 5.600 0 2.800 2.800 0 1 0-5.600 0',
  eyeoff: 'M4 4l16 16M9.500 5.900A9 9 0 0 1 12 5.500c6 0 9.500 6.500 9.500 6.500a17 17 0 0 1-3 3.600M6 7.800A17 17 0 0 0 2.500 12S6 18.500 12 18.500c1.400 0 2.700-.3 3.800-.9',
  trash: 'M4 7h16M9 7V4.500h6V7M6.500 7l1 13h9l1-13M10 11v5.500M14 11v5.500',
  undo: 'M4 9h10a5.500 5.500 0 0 1 0 11h-3M8 5 4 9l4 4',
  redo: 'M20 9H10a5.500 5.500 0 0 0 0 11h3M16 5l4 4-4 4',
  bell: 'M5 17.500h14c-1.300-1.300-1.800-2.700-1.800-5.500V10a5.200 5.200 0 0 0-10.400 0v2c0 2.800-.5 4.200-1.800 5.500zM10 20.500h4',
  code: 'M8.500 7 3.500 12l5 5M15.500 7l5 5-5 5M13.500 4.500l-3 15',
  gear: 'M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1M13 5v4M7 10v4M15 15v4',
  help: 'M9 9a3 3 0 1 1 4.500 2.600c-1 .6-1.500 1.200-1.500 2.400M12 17.800h.01',
  search: 'M4.500 10.500a6 6 0 1 0 12 0 6 6 0 1 0-12 0M15 15l5 5',
  plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', close: 'M6 6l12 12M18 6 6 18', check: 'M5 12.500 10 17.500 19.500 7',
  down: 'M6 9.500 12 15.500 18 9.500', right: 'M9.500 6l6 6-6 6', dots: 'M5.500 12h.01M12 12h.01M18.500 12h.01',
  candles: 'M8 3v4M8 15v5M5.500 7h5v8h-5zM16 5v4M16 16v4M13.500 9h5v7h-5z',
  hollow: 'M8 3v4M8 15v5M5.500 7h5v8h-5z M16 5v4M16 16v4 M13.500 9h5v7h-5zM14.500 11h3M14.500 13.500h3',
  bars: 'M8 4v15M4.500 8H8M8 15h3.500M16.500 6v14M13 10h3.500M16.500 17H20',
  line: 'M3 16l5-6 4 4 9-9',
  area: 'M3 15l5-5 4 3.500 9-8.500M3 20h18M3 20v-5M21 20V5',
  baseline: 'M3 12h18M3 16l4-8 5 9 4-12 5 8',
  heikin: 'M6 6v12M4 9h4v6H4zM12 4v13M10 6.500h4v7h-4zM18 6v14M16 10h4v6h-4z',
  study: 'M3 17c2.500 0 3-10 5.500-10S11.500 17 14 17s3-6 7-6M3 21h18',
  replay: 'M4 5v14M20 5 9 12l11 7z', play: 'M7 4.500v15L19.500 12z', pause: 'M8 5v14M16 5v14', stepf: 'M6 5l9 7-9 7zM18 5v14', stepb: 'M18 5l-9 7 9 7zM6 5v14',
  camera: 'M4 8h3.500L9 5.500h6L16.500 8H20v11H4zM8.800 13.200a3.200 3.200 0 1 0 6.400 0 3.200 3.200 0 1 0-6.400 0',
  download: 'M12 4v11M7.500 11 12 15.500 16.500 11M4.500 19.500h15', upload: 'M12 15.500V4.500M7.500 9 12 4.500 16.500 9M4.500 19.500h15',
  link: 'M10 8.500H7.500a3.500 3.500 0 0 0 0 7H10M14 8.500h2.500a3.500 3.500 0 0 1 0 7H14M9 12h6',
  star: 'M12 4l2.400 5.200 5.600.6-4.200 3.800 1.200 5.600L12 16.300l-5 2.900 1.200-5.600L4 9.800l5.600-.6z',
  expand: 'M4 9.500V4h5.500M14.500 4H20v5.500M20 14.500V20h-5.500M9.500 20H4v-5.500', shrink: 'M9.500 4v5.500H4M20 9.500h-5.500V4M14.500 20v-5.500H20M4 14.500h5.500V20',
  list: 'M4 6.500h16M4 12h16M4 17.500h16', edit: 'M4 20l1-4.500L16 4.500l3.500 3.500L8.500 19zM13.500 7l3.500 3.500',
  spark: 'M12 3.500l1.900 5.600 5.600 1.900-5.600 1.900L12 18.500l-1.900-5.600L4.500 11l5.600-1.900zM19 16.500v4M17 18.500h4',
  plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4', clock: 'M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M12 7.500V12l3 2', table: 'M4 5h16v14H4zM4 10h16M4 14.500h16M10 10v9',
  compare: 'M3 17l5-6 4 3 9-9M3 9l5 3 4-5 9 9', latest: 'M4 12h11M11 7.500l4.500 4.500L11 16.500M20 5v14', copy: 'M8 8h11v12H8zM5 16V4h11', refresh: 'M19.500 12a7.500 7.500 0 1 1-2.200-5.300L20 9M20 4.500V9h-4.500', window: 'M4 5h16v14H4zM4 9h16',
};
Object.assign(P, {
  info: 'M4 18 14 8M2.600 18a1.500 1.500 0 1 0 3 0 1.500 1.500 0 1 0-3 0M14 4h7v7h-7zM17.500 6.800v2.500', angle: 'M4 19 18 5M4 19h16M12 19a8 8 0 0 0-2.300-5.600', regression: 'M3 17 21 9M3 12.500 21 4.500M3 21.500 21 13.500', flat: 'M3 6h18M3 19 21 12', disjoint: 'M3 7 21 4M3 14 21 20',
  schiff: 'M3 14 20 5M8 6l12 5M14 19l6-4M8 6l6 13', mschiff: 'M6 14 20 6M8 5l12 7M14 19l6-4M8 5l6 14', pitchfan: 'M3 12 21 3M3 12h18M3 12l18 9M13 5v14', fibchannel: 'M3 9 17 3M3 13 21 5.500M3 17 21 9.500M7 21l14-6', fibtime: 'M4 4v16M7 4v16M12 4v16M20 4v16', fibtimeext: 'M3 18 8 8l3 6M14 4v16M17 4v16M21 4v16',
  fibfan: 'M4 20 20 4M4 20 20 9M4 20 20 14M4 20 9 4M4 20 14 4', fibarcs: 'M4 20a16 16 0 0 1 16-16M9 20A11 11 0 0 1 20 9M14 20a6 6 0 0 1 6-6', fibcircles: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M7 12a5 5 0 1 0 10 0 5 5 0 1 0-10 0M11 12h2', fibspiral: 'M12 12c0-1.500 2.500-1.500 2.500.5S11 15.500 9.500 12.500 11 6.500 15 7.500s6 6 3 10-11 4-14.500-1', fibwedge: 'M3 20 20 9M3 20 12 3M7.500 11.500a9 9 0 0 1 3.500 3.300M10 7a14 14 0 0 1 5.500 5',
  gannbox: 'M4 4h16v16H4zM4 9h16M4 14.500h16M9 4v16M14.500 4v16', gannsquare: 'M4 4h16v16H4zM4 20 20 4M4 12a8 8 0 0 1 8 8M4 6a14 14 0 0 1 14 14', gannfan: 'M4 20 20 4M4 20 20 12M4 20 12 4M4 20 20 17M4 20 7 4',
  xabcd: 'M3 19 8 6l4 8 5-6 4 11M3 19l9-5M12 14l9 5', cypher: 'M3 18 7 7l5 6 4-10 5 15', abcd: 'M4 18 9 7l5 7 6-10', trianglepat: 'M3 4 21 12 3 20zM3 4l5 13 4-9 3 6', threedrives: 'M3 17l3-6 3 4 3-7 3 4 3-7 3 4', headshoulders: 'M2 18l3-6 3 5 4-13 4 13 3-5 3 6M2 17h20',
  wave5: 'M3 19 7 11l3 4 5-10 2 5 4-6', wave3: 'M4 5l5 10 4-6 6 11', wavetri: 'M3 4l4 14 4-11 4 8 3-5 3 3', wavewxy: 'M3 5l5 9 4-5 4 8 5-7', wavewxyxz: 'M2 4l4 8 3-4 4 8 3-4 5 9', cyclic: 'M4 4v16M9.300 4v16M14.700 4v16M20 4v16', arches: 'M2 17a5 5 0 0 1 10 0 5 5 0 0 1 10 0', sine: 'M2 12c3-9 6-9 10 0s7 9 10 0',
  rangeprofile: 'M4 3v18M20 3v18M4 6h5M4 9.500h9M4 13h12M4 16.500h7', anchorprofile: 'M5 3v18M5 6h6M5 9.500h11M5 13h14M5 16.500h8', avwap: 'M4 19c4-1 5-9 9-9s4 3 8 1M4 5v14M2.500 7 4 5l1.500 2',
  rotrect: 'M9 3 21 12l-6 8L3 11z', circle: 'M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0', polygon: 'M12 3l8 6-3 10H7L4 9z', arc: 'M4 18C6 6 18 6 20 18z', curve: 'M4 18C6 6 18 6 20 18', scurve: 'M4 19C12 19 12 5 20 5', highlighter: 'M4 20h7M8 16l8.500-11 4 3L12 19H8z',
  callout: 'M4 4h16v10h-9l-5 5v-5H4z', pricelabel: 'M3 8h12l5 4-5 4H3zM6.500 12h4', markup: 'M12 4l6 7h-3.500v9h-5v-9H6z', markdown: 'M12 20l6-7h-3.500V4h-5v9H6z', flag: 'M6 3v18M6 4l13 4-13 5', forecast: 'M4 18c2-9 8-12 14-12M14 3l4.500 3L15 10', copybars: 'M6 5v11M4 8h4v5H4zM12 4v12M10 7h4v5h-4zM18 9h.010M18 12h.010M18 15h.010M21 12h.010',
  pricerange: 'M4 4h16M4 20h16M12 7v10M9.500 9.500 12 7l2.500 2.500M9.500 14.500 12 17l2.500-2.500', daterange: 'M4 4v16M20 4v16M7 12h10M9.500 9.500 7 12l2.500 2.500M14.500 9.500 17 12l-2.500 2.500', bothrange: 'M4 5h16v14H4zM12 8v8M8 12h8',
});
const GROUP_ICON = { lines: 'trend', channels: 'channel', fib: 'fib', patterns: 'xabcd', volume: 'rangeprofile', shapes: 'rect', text: 'text', trade: 'long', measure: 'measure' };
export const toolIcon = (id, group) => icon(P[id] ? id : GROUP_ICON[group]);
export function icon(name, cls = '') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', `i ${cls}`); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', P[name] || P.dots); s.append(p);
  if (name === 'dots' || name === 'help') p.setAttribute('stroke-width', name === 'dots' ? '3' : '1.9');
  if (['play', 'candles'].includes(name)) p.setAttribute('fill', 'currentColor');
  return s;
}
// Small picture of a chart layout, from the same numbers that place the charts.
export function layoutIcon(cells) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true');
  for (const [x, y, w, h] of cells) { const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect'); for (const [k, v] of Object.entries({ x: 3 + x * 18 + 0.8, y: 4.5 + y * 15 + 0.8, width: w * 18 - 1.6, height: h * 15 - 1.6 })) r.setAttribute(k, v); s.append(r); }
  return s;
}
