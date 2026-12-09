import { money, UNIT } from './model.js';

const QUOTES = '/marketdata/event/contract/quotes/v1/';
const EVENT = /\/prediction-markets\/v1\/events\/([^/]+)\/?$/;
export const FRESH_MS = 5000;
const CENT = UNIT / 100;

export function suggestedLimit(ask, oppositeAsk) {
  if (ask !== null || oppositeAsk === null || oppositeAsk <= 0 || oppositeAsk >= UNIT) return null;
  const limit = UNIT - oppositeAsk + CENT;
  return Math.min(UNIT - CENT, Math.ceil(limit / CENT) * CENT);
}

function decode(value) {
  try { return decodeURIComponent(value); } catch { return ''; }
}

export function route(path) {
  const match = /(?:^\/events\/|\/prediction-markets\/(?:(?:climate\/)?events\/)?)([^/]+)\/?$/.exec(path);
  return match ? decode(match[1]) : '';
}

export async function fetchEventLabels(fetch, slug, signal) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(slug)) throw new Error('Invalid event slug');
  const url = `https://api.robinhood.com/prediction-markets/v1/events/${encodeURIComponent(slug)}/`;
  const response = await fetch(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal });
  if (!response.ok) throw new Error('Event labels unavailable');
  return response.json();
}

export function requestInfo(input, base, method = 'GET') {
  if (String(method).toUpperCase() !== 'GET') return null;
  let url;
  try { url = new URL(input, base); } catch { return null; }
  if (url.origin === 'https://api.robinhood.com' && url.pathname === QUOTES) {
    if (url.searchParams.getAll('location').includes('orderform')) return null;
    return { kind: 'quotes', ids: url.searchParams.getAll('ids').flatMap(ids => ids.split(',')) };
  }
  if (!['https://api.robinhood.com', 'https://robinhood.com', 'https://www.robinhood.com'].includes(url.origin)) return null;
  const match = EVENT.exec(url.pathname);
  if (match && match.index === 0) return { kind: 'event', slug: decode(match[1]) };
  return null;
}

function metadata(body) {
  const event = body?.event;
  const map = event?.eventContracts;
  if (!map || typeof map !== 'object' || Array.isArray(map)) return null;
  const entries = Object.values(map);
  const ids = new Set();
  for (const entry of entries) {
    if (typeof entry?.id !== 'string' || !entry.id || ids.has(entry.id) ||
        typeof entry.displayShortName !== 'string' || !entry.displayShortName.trim()) return null;
    ids.add(entry.id);
  }
  const dailyTemperature = event.category === 'Climate' &&
    /^Daily (?:Low|High) Temperature\b/i.test(event.name ?? '');
  return entries.length ? entries.map(entry => ({
    id: entry.id,
    label: dailyTemperature ? temperatureLabel(entry) : entry.displayShortName,
  })) : null;
}

function temperatureLabel({ displayShortName, description }) {
  const short = /^([<>])(-?\d+(?:\.\d+)?)$/.exec(displayShortName);
  const condition = /\b(be below|be above|exceed)\s+(-?\d+(?:\.\d+)?)\s*°?\s*F\b/i.exec(description ?? '');
  if (!short || !condition || short[2] !== condition[2]) return displayShortName;
  const lower = short[1] === '<';
  if (lower !== (condition[1].toLowerCase() === 'be below')) return displayShortName;
  return `${lower ? 'Lower' : 'Higher'} than ${short[2]}°F`;
}

function snapshot(contracts, body) {
  const expected = new Set(contracts.map(entry => entry.id));
  if (!Array.isArray(body?.data) || body.data.length !== expected.size) return null;
  const quotes = new Map();
  for (const item of body.data) {
    const data = item?.data;
    if (!expected.delete(data?.instrument_id)) return null;
    const sides = {};
    for (const side of ['yes', 'no']) {
      const raw = data[`${side}_ask_price`];
      const parsed = money(raw);
      if (raw !== null && (parsed === null || parsed > UNIT)) return null;
      sides[side] = parsed;
    }
    quotes.set(data.instrument_id, sides);
  }
  return quotes;
}

export class Market {
  generation = 0;
  sequence = 0;
  path = '';
  contracts = null;
  latest = null;
  events = new Map();
  quoteOrder = 0;

  navigate(path) {
    if (path === this.path) return false;
    this.path = path;
    this.generation++;
    this.contracts = this.events.get(route(path))?.contracts ?? null;
    this.latest = null;
    this.quoteOrder = 0;
    return true;
  }

  start(info, now) {
    return { ...info, now, generation: this.generation, order: ++this.sequence };
  }

  accept(request, body, now) {
    if (request.kind === 'event') {
      const contracts = metadata(body);
      const aliases = body?.event?.urlSlugs;
      const slugs = Array.isArray(aliases) && aliases.length ? aliases : [request.slug];
      const active = route(this.path);
      let changed = false;
      for (const slug of slugs) {
        if (typeof slug !== 'string' || !slug || request.order <= (this.events.get(slug)?.order ?? 0)) continue;
        this.events.delete(slug);
        this.events.set(slug, { contracts, order: request.order });
        if (slug === active && JSON.stringify(this.contracts) !== JSON.stringify(contracts)) {
          this.contracts = contracts;
          this.latest = null;
          this.quoteOrder = request.order;
          changed = true;
        }
      }
      while (this.events.size > 32) this.events.delete(this.events.keys().next().value);
      return changed;
    }
    if (request.generation !== this.generation || now - request.now >= FRESH_MS || !route(this.path)) return false;
    if (!this.contracts || request.order <= this.quoteOrder) return false;
    const expected = new Set(this.contracts.map(contract => contract.id));
    if (request.ids.length !== expected.size || new Set(request.ids).size !== expected.size ||
        request.ids.some(id => !expected.has(id))) return false;
    this.quoteOrder = request.order;
    const quotes = snapshot(this.contracts, body);
    if (!quotes) return false;
    this.latest = { quotes, time: request.now };
    return true;
  }

  current(now) {
    return this.latest && now - this.latest.time < FRESH_MS ? this.latest : null;
  }
}
