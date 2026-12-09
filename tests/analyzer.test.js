import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { money, threshold, scenarios, projectedSettlement, roundSettlementTemperature, wins, evaluate, scan, suggestStrategies } from '../src/model.js';
import { Market, fetchEventLabels, requestInfo, route, suggestedLimit } from '../src/market.js';
import { observe } from '../src/observe.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/market.json', import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
const origin = 'https://api.robinhood.com';
const quoteUrl = origin + '/marketdata/event/contract/quotes/v1/?ids=a,b,c';
const eventUrl = origin + '/prediction-markets/v1/events/example';
const info = url => requestInfo(url, origin);
const path = '/prediction-markets/events/example';
const settings = { fixed: 0, perContract: 0, settlement: false, minimum: 1, maximum: 700000 };
const leg = (label, side, ask, quantity) => ({ ...threshold(label), label, side, ask: money(ask), quantity });
const lower = leg('Lower than 46°F', 'yes', '0.30', 2);
const higher = leg('Higher than 45°F', 'yes', '0.40', 1);
const cover = leg('Lower than 47°F', 'no', '0.02', 3);

test('suggests a whole-cent limit only for a missing ask with a usable opposite quote', () => {
  assert.equal(suggestedLimit(null, money('0.85')), money('0.16'));
  assert.equal(suggestedLimit(null, money('0.845')), money('0.17'));
  assert.equal(suggestedLimit(null, money('0.01')), money('0.99'));
  assert.equal(suggestedLimit(null, money('0.99')), money('0.02'));
  assert.equal(suggestedLimit(money('0.14'), money('0.85')), null);
  assert.equal(suggestedLimit(null, null), null);
  assert.equal(suggestedLimit(null, money('0')), null);
  assert.equal(suggestedLimit(null, money('1')), null);
});

test('strict thresholds, exact boundaries, and NO complements', () => {
  const results = scenarios([lower, higher, cover]);
  assert.equal(results.length, 7);
  assert.deepEqual(results.map(result => wins(lower, result)), [true, true, true, false, false, false, false]);
  assert.deepEqual(results.map(result => wins(higher, result)), [false, false, true, true, true, true, true]);
  assert.deepEqual(results.map(result => wins(cover, result)), [false, false, false, false, false, true, true]);
  assert.equal(threshold('46°F or lower'), null);
  assert.deepEqual(threshold('Higher than -2.5°F'), { lower: false, point: -2.5 });
});

test('manual three-leg portfolio and cent-rounded fees at entry and settlement', () => {
  const result = evaluate([lower, higher, cover], scenarios([lower, higher, cover]), {
    ...settings, fixed: money('0.001'), perContract: money('0.005'), settlement: true,
  });
  assert.equal(result.investment, money('1.11'));
  assert.equal(result.worst, -money('0.12'));
  assert.equal(result.results.at(-1).profit, money('2.86'));
});

test('pair scan includes a threshold gap and filters by net when either leg wins', () => {
  const sides = [leg('Lower than 46°F', 'yes', '0.12', 10), leg('Lower than 47°F', 'no', '0.02', 10)];
  const outcomes = scenarios(sides);
  const limits = { ...settings, minimum: money('8.38'), maximum: money('1.62'), fixed: money('0.01'), perContract: money('0.01') };
  const [match] = scan(sides, outcomes, limits, 10);
  assert.equal(match.minimumWithWinner, money('8.38'));
  assert.equal(match.best, money('8.38'));
  assert.equal(match.bestWithOneWinner, money('8.38'));
  assert.equal(match.netWithNoWinners, -money('1.62'));
  assert.equal(match.worst, -money('1.62'));
  assert.equal(scan(sides, outcomes, { ...limits, minimum: money('8.380001') }, 10).length, 0);
  assert.equal(scan(sides, outcomes, { ...limits, maximum: money('1.619999') }, 10).length, 0);
});

test('pair scan excludes pairs that need both legs to win to make a profit', () => {
  const sides = [leg('Lower than 47°F', 'yes', '0.60', 1), leg('Lower than 46°F', 'no', '0.50', 1)];
  assert.equal(scan(sides, scenarios(sides), { ...settings, minimum: 0, maximum: money('2') }, 1).length, 0);
});

test('pair table sorts by smallest loss, one-winner net, lowest investment, best net, then temperatures', () => {
  const sides = [
    leg('Lower than 45°F', 'yes', '0.20', 1),
    leg('Lower than 46°F', 'yes', '0.20', 1),
    leg('Lower than 47°F', 'no', '0.20', 1),
    leg('Lower than 48°F', 'yes', '0.20', 1),
  ];
  const matches = scan(sides, scenarios(sides), settings, 1);
  assert.equal(matches[0].best, money('1.60'));
  assert.equal(matches[0].bestWithOneWinner, money('0.60'));
  assert.equal(matches[0].worst, money('0.60'));
  assert.deepEqual(matches.map(result => result.legs.map(leg => leg.point)), [
    [47, 48], [45, 47], [46, 47], [45, 46], [45, 48], [46, 48],
  ]);
});

test('observed extrema retain the exact temperature and exclude impossible winning legs', () => {
  const sides = [
    leg('Lower than 46°F', 'yes', '0.20', 1),
    leg('Lower than 46°F', 'no', '0.20', 1),
    leg('Lower than 47°F', 'yes', '0.20', 1),
  ];
  const low = scenarios(sides, 45.5, 'low');
  assert.deepEqual(low.at(-1), { label: 'Exactly 45.5°F', low: 45.5, high: 45.5 });
  const [lowPair] = scan(sides, low, settings, 1);
  assert.deepEqual(lowPair.legs.map(leg => leg.side), ['yes', 'yes']);
  assert.equal(lowPair.results.at(-1).profit, money('1.60'));
  assert.equal(lowPair.bestWithOneWinner, null);
  assert.equal(lowPair.netWithNoWinners, null);
  const high = scenarios(sides, 46, 'high');
  assert.deepEqual(high[0], { label: 'Exactly 46°F', low: 46, high: 46 });
  const [highPair] = scan(sides, high, settings, 1);
  assert.deepEqual(highPair.legs.map(leg => leg.side), ['no', 'yes']);
  assert.equal(highPair.results[0].profit, money('1.60'));
  assert.equal(highPair.worst, money('0.60'));
});

test('rest-of-day forecast keeps only pairs with two projected winners', () => {
  const sides = [
    leg('Lower than 30°F', 'yes', '0.10', 1),
    leg('Lower than 30°F', 'no', '0.10', 1),
    leg('Lower than 31°F', 'yes', '0.20', 1),
  ];
  const projected = projectedSettlement(30.2, 34, 'low');
  assert.equal(projected, 30);
  const outcomes = scenarios(sides, roundSettlementTemperature(30.2), 'low');
  const [pair, ...others] = scan(sides, outcomes, settings, 1, projected);
  assert.equal(others.length, 0);
  assert.deepEqual(pair.legs.map(leg => leg.side), ['no', 'yes']);
  assert.equal(pair.results.at(-1).winnerCount, 2);
  assert.equal(pair.worst, money('0.70'));
  assert.equal(projectedSettlement(30.2, 27.5, 'low'), 28);
  assert.equal(projectedSettlement(30.2, 34.5, 'high'), 35);
  assert.equal(projectedSettlement(-2.5, -4, 'high'), -3);
});

test('suggested strategies size the hedge to the smallest quantity profitable throughout the forecast band', () => {
  const sides = [
    leg('Higher than 47°F', 'yes', '0.71', 10),
    leg('Higher than 48°F', 'yes', '0.71', 10),
    leg('Higher than 43°F', 'yes', '0.97', 10),
    leg('Higher than 46°F', 'yes', '0.97', 10),
  ];
  const limits = { ...settings, fixed: money('0.01'), perContract: money('0.01'),
    minimum: money('0.01'), maximum: money('2000') };
  const band = [47, 48, 49];
  const results = suggestStrategies(sides, band, limits, 10);
  const [hedged, unhedged] = results;
  assert.deepEqual(hedged.base, sides.slice(0, 2));
  assert.deepEqual(hedged.hedge, sides.slice(2));
  assert.equal(hedged.hedgeQuantity, 362);
  assert.equal(hedged.investment, money('723.96'));
  assert.deepEqual(hedged.profits, ['0.04', '10.04', '20.04'].map(money));
  assert.equal(unhedged.hedge, undefined);
  const outcomes = band.map(point => ({ low: point, high: point }));
  const previousSize = [...hedged.base, ...hedged.hedge.map(leg => ({ ...leg, quantity: 361 }))];
  assert.ok(evaluate(previousSize, outcomes, limits).worst < limits.minimum);
  assert.equal(suggestStrategies(sides, band, { ...limits, maximum: money('723.95') }, 10)[0].hedge, undefined);

  const moreSides = [...sides, leg('Higher than 44°F', 'yes', '0.10', 10),
    leg('Higher than 45°F', 'yes', '0.20', 10)];
  assert.equal(suggestStrategies(moreSides, band, limits, 10).length, 3);
});

test('suggested strategies exclude legs whose fees consume their winning payout', () => {
  const band = [33, 34];
  const limits = { ...settings, fixed: money('0.01'), perContract: money('0.01'),
    minimum: money('0.01'), maximum: money('100') };
  const costly = leg('Lower than 35°F', 'yes', '0.99', 1);
  const sides = [leg('Lower than 34°F', 'no', '0.91', 1), costly,
    leg('Lower than 30°F', 'no', '0.92', 7), leg('Lower than 32°F', 'no', '0.90', 7)];
  const screenshot = evaluate(sides, band.map(point => ({ low: point, high: point })), limits);
  assert.equal(screenshot.investment, money('14.84'));
  assert.deepEqual(screenshot.results.map(result => result.profit), ['0.16', '1.16'].map(money));
  const strategies = suggestStrategies(sides, band, limits, 1);
  assert.ok(strategies.length > 0);
  assert.ok(strategies.every(({ base, hedge }) => ![...base, ...(hedge ?? [])].includes(costly)));

  const amortized = leg('Lower than 35°F', 'yes', '0.98', 2);
  const candidates = [amortized, sides[2]];
  assert.equal(suggestStrategies(candidates, band, limits, 1).length, 0);
  assert.equal(suggestStrategies(candidates, band, limits, 2).length, 1);
  assert.equal(suggestStrategies(candidates, band, { ...limits, settlement: true }, 2).length, 0);
});

test('suggested strategies exclude known losing legs from both pairs after an observed high', () => {
  const eliminated = [leg('Higher than 42°F', 'no', '0.01', 10), leg('Higher than 43°F', 'no', '0.01', 10)];
  const atBoundary = leg('Higher than 47°F', 'no', '0.10', 10);
  const sides = [...eliminated, atBoundary, leg('Higher than 46°F', 'yes', '0.10', 10),
    leg('Higher than 48°F', 'no', '0.20', 10)];
  const limits = { ...settings, maximum: money('100') };
  const band = [47, 48, 49];
  const selected = results => results.flatMap(result => [...result.base, ...(result.hedge ?? [])]);
  assert.ok(selected(suggestStrategies(sides, band, limits, 10)).some(leg => eliminated.includes(leg)));
  const legs = selected(suggestStrategies(sides, band, limits, 10, scenarios(sides, 47, 'high')));
  assert.ok(legs.includes(atBoundary));
  assert.ok(legs.every(leg => !eliminated.includes(leg)));
});

test('recognizes the public climate event route and ignores the category listing', () => {
  const slug = 'daily-low-temperature-in-miami-december-3-2026-dec-03-2026';
  const market = new Market();
  const listing = '/us/en/prediction-markets/climate/daily-low-temperature/';
  assert.equal(route(listing), '');
  assert.equal(route('/prediction-markets/climate/events/'), '');
  market.navigate('/us/en/prediction-markets/climate/events/' + slug + '/');
  assert.equal(route(market.path), slug);
  const request = market.start(info(eventUrl.replace('example', slug)), 10);
  assert.equal(market.accept(request, fixture, 11), true);
  const batch = market.start(info(quoteUrl), 12);
  assert.equal(market.accept(batch, fixture.quotes, 13), true);
  market.navigate(listing);
  assert.equal(market.current(14), null);
});

test('accepts event labels and quotes on the Robinhood prediction hub event route', () => {
  const url = new URL('https://robinhood.com/events/daily-low-temperature-in-oklahoma-city-december-4-2026-dec-04-2026?source=prediction_hub_card');
  const slug = 'daily-low-temperature-in-oklahoma-city-december-4-2026-dec-04-2026';
  const market = new Market();
  market.navigate(url.pathname);
  assert.equal(route(market.path), slug);
  assert.equal(route('/events/'), '');
  assert.equal(market.accept(market.start(info(eventUrl.replace('example', slug)), 10), fixture, 11), true);
  assert.equal(market.accept(market.start(info(quoteUrl), 12), fixture.quotes, 13), true);
});

test('interprets compact climate labels only when confirmed by a Fahrenheit description', () => {
  const market = new Market();
  market.navigate(path);
  const event = {
    name: 'Daily Low Temperature in Oklahoma City December 4 2026',
    category: 'Climate',
    eventContracts: {
      a: { id: 'a', displayShortName: '<41', description: 'Will the lowest temperature in Oklahoma City be below 41 F on December 4, 2026?' },
      b: { id: 'b', displayShortName: '>42', description: 'Will the lowest temperature be above 42 °F?' },
      c: { id: 'c', displayShortName: '<43', description: 'Will the lowest temperature be below 43 C?' },
    },
  };
  assert.equal(market.accept(market.start(info(eventUrl), 10), { event }, 11), true);
  assert.deepEqual(market.contracts.map(({ label }) => label), ['Lower than 41°F', 'Higher than 42°F', '<43']);
});

test('daily high labels using exceed remain strict at the threshold', () => {
  const market = new Market();
  market.navigate(path);
  const event = {
    name: 'Daily High Temperature in Oklahoma City December 7 2026',
    category: 'Climate',
    eventContracts: {
      a: { id: 'a', displayShortName: '>42', description: 'Will the highest temperature in Oklahoma City exceed 42 F on December 7, 2026?' },
      b: { id: 'b', displayShortName: '<43', description: 'Will the highest temperature in Oklahoma City exceed 43 F on December 7, 2026?' },
    },
  };
  assert.equal(market.accept(market.start(info(eventUrl), 10), { event }, 11), true);
  const [high, mismatch] = market.contracts;
  const yes = { ...threshold(high.label), side: 'yes' };
  assert.equal(high.label, 'Higher than 42°F');
  assert.equal(wins(yes, { low: 42, high: 42 }), false);
  assert.equal(wins(yes, { low: 43, high: 43 }), true);
  assert.equal(threshold(mismatch.label), null);
});

test('manual label loading makes one credential-free request for the event', async () => {
  const calls = [];
  const fetch = async (...args) => {
    calls.push(args);
    return { ok: true, json: async () => fixture };
  };
  const signal = new AbortController().signal;
  const body = await fetchEventLabels(fetch, 'example', signal);
  assert.deepEqual(calls, [[eventUrl + '/', {
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal,
  }]]);
  const market = new Market();
  market.navigate('/events/example');
  assert.equal(market.accept(market.start(info(eventUrl), 10), body, 11), true);
  assert.equal(market.contracts.length, 3);
  await assert.rejects(fetchEventLabels(fetch, '../other', signal));
  assert.equal(calls.length, 1);
  await assert.rejects(fetchEventLabels(async () => ({ ok: false }), 'example', signal));
});

test('exact GET filtering and order-form exclusion', () => {
  assert.deepEqual(info(quoteUrl).ids, ['a', 'b', 'c']);
  assert.equal(info(quoteUrl + '&location=orderform'), null);
  assert.equal(info(quoteUrl.replace('api.robinhood.com', 'robinhood.com.example')), null);
  assert.equal(requestInfo(quoteUrl, origin, 'POST'), null);
  assert.equal(info(eventUrl).slug, 'example');
});

test('retains passively observed event labels across navigation, matching by event slug', () => {
  const market = new Market();
  market.navigate('/prediction-markets/climate/');
  const prefetch = market.start(info(eventUrl.replace('example', 'event-id')), 10);
  const response = { event: { ...fixture.event, urlSlugs: ['example'] } };
  assert.equal(market.accept(prefetch, response, 20), false);
  market.navigate('/events/another');
  assert.equal(market.contracts, null);
  market.navigate('/events/example');
  assert.equal(market.contracts.length, 3);
  assert.equal(market.accept(market.start(info(quoteUrl), 21), fixture.quotes, 22), true);
  market.navigate('/events/another');
  assert.equal(market.contracts, null);
  assert.equal(market.current(23), null);
  market.navigate('/events/example');
  assert.equal(market.contracts.length, 3);
  assert.equal(market.current(24), null);
});

test('complete snapshots, null asks, ordering, route isolation, and expiry', () => {
  const market = new Market();
  market.navigate(path);
  const early = market.start(info(quoteUrl), 5);
  assert.equal(market.accept(early, fixture.quotes, 6), false);
  const labels = market.start(info(eventUrl), 10);
  assert.equal(market.accept(labels, fixture, 12), true);
  const old = market.start(info(quoteUrl), 20);
  const valid = market.start(info(quoteUrl), 30);
  const partial = market.start(info(quoteUrl.replace('a,b,c', 'a,b')), 35);
  assert.equal(market.accept(partial, fixture.quotes, 36), false);
  assert.equal(market.accept(valid, fixture.quotes, 40), true);
  assert.equal(market.current(40).quotes.get('c').yes, null);
  assert.equal(market.current(40).quotes.get('c').no, 20000);
  assert.equal(market.accept(old, fixture.quotes, 41), false);
  const malformed = market.start(info(quoteUrl), 50);
  assert.equal(market.accept(malformed, { data: [fixture.quotes.data[0], ...fixture.quotes.data.slice(0, 2)] }, 51), false);
  assert.equal(market.current(5029).time, 30);
  assert.equal(market.current(5030), null);
  const pending = market.start(info(quoteUrl), 5030);
  market.navigate('/prediction-markets/events/another');
  market.navigate(path);
  assert.equal(market.accept(pending, fixture.quotes, 5031), false);
  assert.equal(market.contracts.length, 3);
});

test('fetch and XHR pass through, observe once, and restore original methods', async () => {
  class FakeXHR extends EventTarget {
    open() { return 'opened'; }
    send() { this.dispatchEvent(new Event('loadend')); return 'sent'; }
    status = 200;
    responseType = 'json';
    response = fixture.quotes;
  }
  const win = new EventTarget();
  const response = new Response(JSON.stringify(fixture.quotes));
  const promise = Promise.resolve(response);
  const fetch = () => promise;
  const push = () => 'pushed';
  Object.assign(win, { URL, XMLHttpRequest: FakeXHR, fetch, history: { pushState: push, replaceState: push }, location: { href: origin } });
  const seen = [];
  let navigated = 0;
  let finishFetch;
  const fetched = new Promise(resolve => { finishFetch = resolve; });
  const originalSend = FakeXHR.prototype.send;
  const stop = observe(win, data => data, (request, data) => {
    seen.push([request, data]);
    if (seen.length === 2) finishFetch();
  }, () => navigated++);
  assert.equal(win.fetch(quoteUrl), promise);
  assert.equal(win.fetch(quoteUrl + '&location=orderform'), promise);
  const xhr = new FakeXHR();
  assert.equal(xhr.open('GET', quoteUrl), 'opened');
  assert.equal(xhr.send(), 'sent');
  assert.equal(win.history.pushState({}, '', '/example'), 'pushed');
  await fetched;
  assert.deepEqual(await response.json(), fixture.quotes);
  assert.equal(seen.length, 2);
  assert.equal(navigated, 1);
  stop();
  assert.equal(win.fetch, fetch);
  assert.equal(FakeXHR.prototype.send, originalSend);
  assert.equal(win.history.pushState, push);
});

test('distribution embeds the same self-contained, executable payload', () => {
  const file = name => readFileSync(new URL(`../docs/${name}`, import.meta.url), 'utf8');
  const payload = file('bookmarklet.txt').trim();
  assert.equal(file('index.html').split(payload).length, 3);
  assert.ok(payload.startsWith('javascript:'));
  let stopped = false;
  const window = { [Symbol.for('temperature-market-analyzer.stop')]: () => { stopped = true; } };
  const result = vm.runInNewContext(decodeURIComponent(payload.slice('javascript:'.length)), { window });
  assert.equal(result, undefined);
  assert.equal(stopped, true);
});
