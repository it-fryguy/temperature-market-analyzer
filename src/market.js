import { money, UNIT } from './model.js';

const QUOTES = '/marketdata/event/contract/quotes/v1/';
const EVENT = /\/prediction-markets\/v1\/events\/([^/]+)\/?$/;
export const FRESH_MS = 5000;

function decode(value) {
  try { return decodeURIComponent(value); } catch { return ''; }
}

export function route(path) {
  const match = /(?:^\/events\/|\/prediction-markets\/(?:(?:climate\/)?events\/)?)([^/]+)\/?$/.exec(path);
  return match ? decode(match[1]) : '';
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
  const map = body?.event?.eventContracts;
  if (!map || typeof map !== 'object' || Array.isArray(map)) return null;
  const entries = Object.values(map);
  const ids = new Set();
  for (const entry of entries) {
    if (typeof entry?.id !== 'string' || !entry.id || ids.has(entry.id) ||
        typeof entry.displayShortName !== 'string' || !entry.displayShortName.trim()) return null;
    ids.add(entry.id);
  }
  return entries.length ? entries.map(({ id, displayShortName }) => ({ id, label: displayShortName })) : null;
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
  eventOrder = 0;
  quoteOrder = 0;

  navigate(path) {
    if (path === this.path) return false;
    this.path = path;
    this.generation++;
    this.contracts = null;
    this.latest = null;
    this.eventOrder = 0;
    this.quoteOrder = 0;
    return true;
  }

  start(info, now) {
    return { ...info, now, generation: this.generation, order: ++this.sequence };
  }

  accept(request, body, now) {
    if (request.generation !== this.generation || now - request.now >= FRESH_MS || !route(this.path)) return false;
    if (request.kind === 'event') {
      if (request.slug !== route(this.path) || request.order <= this.eventOrder) return false;
      this.eventOrder = request.order;
      const contracts = metadata(body);
      if (JSON.stringify(this.contracts) === JSON.stringify(contracts)) return false;
      this.contracts = contracts;
      this.latest = null;
      this.quoteOrder = request.order;
      return true;
    }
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
