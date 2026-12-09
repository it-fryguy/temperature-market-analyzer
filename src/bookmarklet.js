import { UNIT, money, threshold, scenarios, projectedSettlement, roundSettlementTemperature, evaluate, meetsLimits, scan, suggestStrategies } from './model.js';
import { Market, route, fetchEventLabels, suggestedLimit } from './market.js';
import { observe } from './observe.js';

const key = Symbol.for('temperature-market-analyzer.stop');
if (typeof window[key] === 'function') {
  window[key]();
} else if (['robinhood.com', 'www.robinhood.com'].includes(location.hostname)) {
  install();
} else {
  alert('Open Robinhood in this tab before running the Temperature Market Analyzer.');
}

function install() {
  const market = new Market();
  const fetchPublic = window.fetch.bind(window);
  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      :host { all: initial; position:fixed; right:12px; top:12px; z-index:2147483647; width:min(430px,calc(100vw - 24px)); color:#182630; font:14px/1.45 system-ui,sans-serif }
      * { box-sizing:border-box }
      section { max-height:calc(100dvh - 24px); overflow:auto; overscroll-behavior:contain; background:#f7fafb; border:1px solid #aabdc6; border-radius:14px; box-shadow:0 12px 42px #10253540; padding:16px }
      header { display:flex; justify-content:space-between; align-items:center; gap:10px }
      h2,h3 { margin:0 }
      h2 { font-size:18px }
      h3 { font-size:15px }
      p { margin:8px 0 }
      fieldset { border:1px solid #aabdc6; border-radius:8px; padding:8px; margin:10px 0 }
      .settings { display:grid; grid-template-columns:1fr 1fr; gap:8px }
      label { display:block }
      [hidden] { display:none }
      input:not([type=checkbox]), select { font:inherit; width:100%; min-width:0; padding:5px; border:1px solid #8ca1aa; border-radius:5px; background:white; color:inherit }
      button, summary { cursor:pointer }
      button { font:inherit; padding:6px 10px; color:white; background:#154d5c; border:0; border-radius:6px }
      #status { background:#e3edf0; padding:8px; border-radius:6px }
      table { width:100%; border-collapse:collapse; table-layout:fixed; margin:6px 0 }
      th,td { border-bottom:1px solid #d8e3e6; padding:4px; text-align:left; overflow-wrap:anywhere }
      th:first-child { width:45% }
      #pairs { overflow-x:auto }
      #pairs table { table-layout:auto; font-size:12px; font-variant-numeric:tabular-nums }
      #pairs th,#pairs td { padding:4px 3px; white-space:nowrap }
      #pairs th:first-child { width:auto }
      #pairs :is(th,td):nth-child(n+5) { text-align:right }
      #pairs .gain { color:#14653e }
      #pairs .loss { color:#a5252c }
      small { display:block }
      details { margin:8px 0 }
      @media(max-width:650px) { :host { top:auto; bottom:0; right:0; width:100% } section { max-height:65dvh; border-radius:14px 14px 0 0; padding-bottom:max(16px,env(safe-area-inset-bottom)) } }
    </style>
    <section aria-label="Temperature Market Analyzer">
      <header><h2>Temperature Market Analyzer</h2><button id="close" type="button">Close</button></header>
      <p id="status" role="status"></p>
      <button id="load-labels" type="button" hidden>Load labels</button>
      <p>Results assume each leg fills in full at its live ask or suggested limit. Fill quantities are unknown.</p>
      <fieldset class="settings"><legend>Scanner and fee settings</legend>
        <label>Quantity per leg<input id="quantity" inputmode="numeric" value="1"></label>
        <label title="Net profit in dollars when one leg wins">Min profit if 1 wins<input id="minimum" inputmode="decimal" value="0.01"></label>
        <label>Maximum investment ($)<input id="maximum" inputmode="decimal" value="100"></label>
        <label>Fixed fee per order ($)<input id="fixed" inputmode="decimal" value="0.01"></label>
        <label>Fee per contract ($)<input id="perContract" inputmode="decimal" value="0.01"></label>
        <label><input id="settlement" type="checkbox"> Also charge fees on winning legs at settlement</label>
      </fieldset>
      <fieldset class="settings"><legend>Temperature comparison</legend>
        <label>Temperature (°F)<input id="temperature" inputmode="decimal" placeholder="Optional"></label>
        <label>Use as<select id="temperature-mode"><option value="forecast">Forecast</option><option value="observed">Observed high or low</option></select></label>
        <label id="remaining-forecast-field" hidden><span id="remaining-forecast-label">Rest-of-day forecast (°F)</span><input id="remaining-forecast" inputmode="decimal" placeholder="Optional"></label>
        <small id="temperature-note" style="grid-column:1/-1" role="status"></small>
      </fieldset>
      <details open><summary>Quotes and manual quantities</summary>
        <table><thead><tr><th scope="col">Contract</th><th scope="col">Buy YES</th><th scope="col">Buy NO</th></tr></thead><tbody id="contracts"></tbody></table>
        <small id="limit-note" hidden>Suggested limits are estimated from the opposite ask.</small>
      </details>
      <h3>Manual portfolio</h3><div id="manual"></div>
      <h3>Equal-quantity pairs</h3><div id="pairs"></div>
      <h3>Suggested strategy</h3><div id="strategies"></div>
    </section>`;
  const get = id => root.getElementById(id);
  const rows = [];
  const format = value => (value < 0 ? '-$' : '$') + (Math.abs(value) / UNIT).toFixed(6).replace(/(\.\d{2}\d*?)0+$/, '$1');
  let lastContracts;
  let lastSnapshot;
  let stopObserving;
  let timer;
  let labelsRequest;
  let labelsFailed = false;

  function append(parent, tag, value) {
    const element = document.createElement(tag);
    if (value !== undefined) element.textContent = value;
    parent.append(element);
    return element;
  }

  function showResult(parent, result, title) {
    const details = append(parent, 'details');
    append(details, 'summary', title);
    const limitLegs = result.legs.filter(leg => leg.usesSuggestedLimit);
    if (limitLegs.length) append(details, 'small', limitLegs.map(describeLeg).join(' + '));
    append(details, 'p', `Upfront ${format(result.investment)} · Worst-case net ${format(result.worst)}`);
    if (result.minimumWithWinner !== null) {
      append(details, 'p', `Minimum net if any leg wins: ${format(result.minimumWithWinner)}`);
    }
    const list = append(details, 'ul');
    for (const outcome of result.results) append(list, 'li', `${outcome.label} · ${format(outcome.profit)}`);
    return details;
  }

  function describeLeg(leg) {
    const position = `${leg.side.toUpperCase()} ${leg.lower ? '<' : '>'}${leg.point}°F`;
    return leg.usesSuggestedLimit ? `${position} (suggested limit ${format(leg.ask)})` : position;
  }

  function count(value, allowZero = false) {
    if (allowZero && value === '') return 0;
    if (!/^\d{1,5}$/.test(value)) return null;
    const parsed = Number(value);
    return parsed >= (allowZero ? 0 : 1) && parsed <= 10000 ? parsed : null;
  }

  function readTemperature(id) {
    const value = get(id).value.trim();
    if (!value) return null;
    const temperature = Number(value);
    return /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value) && Number.isFinite(temperature) ? temperature : NaN;
  }

  function topTwo(values) {
    return new Set([...new Set(values)].sort((a, b) => b - a).slice(0, 2));
  }

  function render(force = false) {
    const contracts = market.contracts;
    const latest = market.current(performance.now());
    if (lastContracts !== contracts) {
      lastContracts = contracts;
      rows.length = 0;
      get('contracts').replaceChildren();
      for (const contract of contracts ?? []) {
        const tr = append(get('contracts'), 'tr');
        append(tr, 'td', contract.label);
        for (const side of ['yes', 'no']) {
          const cell = append(tr, 'td');
          const price = append(cell, 'small');
          const suggestion = append(cell, 'small');
          const input = append(cell, 'input');
          input.inputMode = 'numeric';
          input.placeholder = 'Qty';
          input.setAttribute('aria-label', `${contract.label} ${side.toUpperCase()} quantity`);
          rows.push({ ...contract, ...threshold(contract.label), side, price, suggestion, input });
        }
      }
      force = true;
    }
    const slug = route(market.path);
    const observedMode = get('temperature-mode').value === 'observed';
    const dailyExtreme = /^daily-(low|high)-temperature(?:-|$)/i.exec(slug)?.[1]?.toLowerCase();
    get('remaining-forecast-field').hidden = !observedMode || !dailyExtreme;
    const forecastLabel = get('remaining-forecast-label');
    const forecastText = `Rest-of-day forecast ${dailyExtreme ?? ''} (°F)`;
    if (forecastLabel.textContent !== forecastText) forecastLabel.textContent = forecastText;
    const labelsButton = get('load-labels');
    labelsButton.hidden = !slug || Boolean(contracts);
    labelsButton.disabled = Boolean(labelsRequest);
    const missingLabels = labelsRequest ? 'Loading event labels…'
      : labelsFailed ? 'Could not load event labels. Try again.' : 'Waiting for event labels.';
    const status = !slug ? 'Open a temperature event in Robinhood.'
      : !contracts ? missingLabels
      : !latest ? 'Waiting for a complete, fresh quote snapshot.'
      : `Live asks for ${contracts.length} contracts. Prices expire after 5 seconds.`;
    if (get('status').textContent !== status) get('status').textContent = status;
    if (!force && lastSnapshot === latest) return;
    lastSnapshot = latest;

    const sides = [];
    const manualLegs = [];
    let invalidManual = false;
    let hasSuggestedLimit = false;
    for (const { input, price, suggestion, ...row } of rows) {
      const quote = latest?.quotes.get(row.id);
      const ask = quote?.[row.side] ?? null;
      const oppositeAsk = quote?.[row.side === 'yes' ? 'no' : 'yes'] ?? null;
      const limit = suggestedLimit(ask, oppositeAsk);
      price.textContent = ask === null ? '--' : format(ask);
      suggestion.textContent = limit === null ? '' : `Suggested limit ${format(limit)}`;
      suggestion.hidden = limit === null;
      if (limit !== null) hasSuggestedLimit = true;
      const entryPrice = ask ?? limit;
      const leg = { ...row, ask: entryPrice, usesSuggestedLimit: limit !== null };
      const quantity = count(input.value.trim(), true);
      if (entryPrice !== null) sides.push(leg);
      if (quantity === null || (quantity > 0 && entryPrice === null)) invalidManual = true;
      else if (quantity > 0) manualLegs.push({ ...leg, quantity });
    }
    get('limit-note').hidden = !hasSuggestedLimit;

    const manual = get('manual');
    const pairs = get('pairs');
    const strategies = get('strategies');
    const openManual = manual.querySelector('details')?.open ?? true;
    manual.replaceChildren();
    pairs.replaceChildren();
    strategies.replaceChildren();
    if (!latest) return;
    if (rows.some(row => row.point === undefined)) {
      append(manual, 'p', 'This event includes labels outside the supported strict Fahrenheit threshold format.');
      return;
    }

    const settings = {
      minimum: money(get('minimum').value.trim()),
      maximum: money(get('maximum').value.trim()),
      fixed: money(get('fixed').value.trim()),
      perContract: money(get('perContract').value.trim()),
      settlement: get('settlement').checked,
    };
    if (settings.fixed === null || settings.perContract === null) {
      append(manual, 'p', 'Enter valid nonnegative dollar amounts for both fees.');
      return;
    }
    const temperature = readTemperature('temperature');
    const observed = observedMode && temperature !== null;
    const remainingForecast = observedMode && dailyExtreme ? readTemperature('remaining-forecast') : null;
    const invalidTemperature = Number.isNaN(temperature) || Number.isNaN(remainingForecast);
    const awaitingObservation = remainingForecast !== null && temperature === null;
    const hasProjection = observed && dailyExtreme && remainingForecast !== null && !invalidTemperature;
    const projected = hasProjection ? projectedSettlement(temperature, remainingForecast, dailyExtreme) : null;
    const bound = hasProjection ? roundSettlementTemperature(temperature) : temperature;
    const comparisonTemperature = projected ?? temperature;
    const temperatureNote = get('temperature-note');
    const comparisonNote = invalidTemperature ? 'Enter a valid temperature in °F.'
      : observed && !dailyExtreme ? 'Observed mode requires a daily high or low event.'
      : awaitingObservation ? `Enter the observed ${dailyExtreme} to use the rest-of-day forecast.`
      : hasProjection ? `Projected settlement: ${projected}°F. Both legs must win there. Risk columns use the observed ${dailyExtreme} of ${bound}°F.`
      : observed ? `Use the running ${dailyExtreme} on the settlement scale. Showing outcomes at or ${dailyExtreme === 'low' ? 'below' : 'above'} ${temperature}°F.`
      : '';
    if (temperatureNote.textContent !== comparisonNote) temperatureNote.textContent = comparisonNote;
    if (invalidTemperature || awaitingObservation || (observed && !dailyExtreme)) return;
    const outcomes = observed ? scenarios(rows, bound, dailyExtreme) : scenarios(rows);
    const comparisonIndex = comparisonTemperature === null ? -1 : outcomes.findIndex(({ low, high }) =>
      low === high ? low === comparisonTemperature : low < comparisonTemperature && comparisonTemperature < high);
    const filtersValid = settings.minimum !== null && settings.maximum !== null;
    if (invalidManual) append(manual, 'p', 'Use whole quantities from 0 to 10,000 and select sides with a live ask or suggested limit.');
    else if (!manualLegs.length) append(manual, 'p', 'Enter a quantity beside each side you want to buy.');
    else {
      const result = evaluate(manualLegs, outcomes, settings);
      const title = filtersValid
        ? meetsLimits(result, settings)
          ? 'Meets profit and investment limits' : 'Outside profit or investment limits'
        : 'Settlement outcomes';
      showResult(manual, result, title).open = openManual;
    }
    const quantity = count(get('quantity').value.trim());
    if (!filtersValid || quantity === null) {
      append(pairs, 'p', 'Enter valid dollar limits and a quantity from 1 to 10,000.');
      return;
    }
    const strategyTemperature = observedMode ? projected : temperature;
    if (strategyTemperature === null) {
      append(strategies, 'p', 'Enter a forecast to compare strategies within 1°F of the projected settlement.');
    } else {
      const center = roundSettlementTemperature(strategyTemperature);
      const band = [center - 1, center, center + 1].filter(point => !observed ||
        (dailyExtreme === 'low' ? point <= bound : point >= bound));
      const suggestions = suggestStrategies(sides, band, settings, quantity, observed ? outcomes : null);
      append(strategies, 'p', `Settlement band: ${band.map(point => `${point}°F`).join(', ')}. Ranked by highest possible net, then highest minimum net.`);
      if (!suggestions.length) append(strategies, 'p', 'No strategies meet your profit and investment limits throughout this band.');
      else {
        const list = append(strategies, 'ol');
        for (const suggestion of suggestions) {
          const item = append(list, 'li');
          const describe = legs => legs.map(describeLeg).join(' + ');
          append(item, 'strong', `${describe(suggestion.base)} · ${quantity} per leg`);
          if (suggestion.hedge) append(item, 'small', `Hedge: ${describe(suggestion.hedge)} · ${suggestion.hedgeQuantity} per leg`);
          append(item, 'small', `Upfront ${format(suggestion.investment)} · Best net ${format(suggestion.best)} · Minimum net ${format(suggestion.worst)}`);
          append(item, 'small', band.map((point, index) => `${point}°F: ${format(suggestion.profits[index])}`).join(' · '));
        }
      }
    }
    const matches = scan(sides, outcomes, settings, quantity, projected);
    if (!matches.length) {
      append(pairs, 'p', hasProjection ? `No pairs win on both legs at ${projected}°F and meet your limits.`
        : 'No pairs meet both limits at the available prices.');
      return;
    }
    if (matches.some(result => result.legs.some(leg => leg.usesSuggestedLimit))) {
      append(pairs, 'small', '* Uses a suggested limit for this leg.');
    }
    const table = append(pairs, 'table');
    table.setAttribute('aria-label', 'Equal-quantity pairs');
    const headers = append(append(table, 'thead'), 'tr');
    const columns = [
      ['°A', 'First temperature threshold'], ['Y/N', 'First position'],
      ['°B', 'Second temperature threshold'], ['Y/N', 'Second position'],
      ['$IN', 'Upfront amount'], ['2-W', 'Best-case net'],
      ['1-W', 'Highest net with exactly one winner'], ['2-L', 'Net if both legs lose'],
    ];
    if (comparisonIndex !== -1) columns.push([`${comparisonTemperature}°F`, `Net if settlement is ${comparisonTemperature}°F`]);
    for (const [label, description] of columns) {
      const header = append(headers, 'th', label);
      header.scope = 'col';
      header.title = description;
      header.setAttribute('aria-label', description);
    }
    const body = append(table, 'tbody');
    const topBest = topTwo(matches.map(result => result.best));
    const topComparison = comparisonIndex === -1 ? new Set() :
      topTwo(matches.map(result => result.results[comparisonIndex].profit));
    for (const result of matches) {
      const row = append(body, 'tr');
      for (const leg of result.legs) {
        append(row, 'td', `${leg.lower ? '<' : '>'}${leg.point}`);
        const position = leg.side === 'yes' ? 'Y' : 'N';
        const cell = append(row, 'td', leg.usesSuggestedLimit ? `${position}*` : position);
        if (leg.usesSuggestedLimit) {
          cell.title = describeLeg(leg);
          cell.setAttribute('aria-label', cell.title);
        }
      }
      const amounts = [[result.investment], [result.best, topBest.has(result.best)],
        [result.bestWithOneWinner], [result.netWithNoWinners]];
      for (const [amount, bold] of amounts) {
        const cell = append(row, 'td');
        const content = bold ? append(cell, 'strong') : cell;
        content.textContent = amount === null ? '—' : format(amount).replace('$', '');
      }
      if (comparisonIndex !== -1) {
        const net = result.results[comparisonIndex].profit;
        const cell = append(row, 'td');
        cell.classList.toggle('gain', net > 0);
        cell.classList.toggle('loss', net < 0);
        const content = topComparison.has(net) ? append(cell, 'strong') : cell;
        content.textContent = format(net).replace('$', '');
      }
    }
  }

  function navigate() {
    if (market.navigate(location.pathname)) {
      labelsRequest?.abort();
      labelsRequest = undefined;
      labelsFailed = false;
      get('temperature').value = '';
      get('remaining-forecast').value = '';
      get('temperature-note').textContent = '';
      lastContracts = undefined;
      render(true);
    }
  }

  async function loadLabels() {
    navigate();
    const slug = route(market.path);
    if (!slug || market.contracts || labelsRequest) return;
    const controller = new AbortController();
    labelsRequest = controller;
    const request = market.start({ kind: 'event', slug }, performance.now());
    const timeout = setTimeout(() => controller.abort(), 10_000);
    render();
    try {
      const body = await fetchEventLabels(fetchPublic, slug, controller.signal);
      navigate();
      if (labelsRequest === controller && !controller.signal.aborted && !market.contracts) {
        market.accept(request, body, performance.now());
      }
    } catch {
      // The status below allows a retry if no passive response supplied the labels.
    } finally {
      clearTimeout(timeout);
      if (labelsRequest === controller) {
        labelsRequest = undefined;
        labelsFailed = !market.contracts;
        render();
      }
    }
  }

  function close() {
    labelsRequest?.abort();
    labelsRequest = undefined;
    stopObserving?.();
    clearInterval(timer);
    host.remove();
    if (window[key] === close) delete window[key];
  }

  get('close').addEventListener('click', close);
  get('load-labels').addEventListener('click', loadLabels);
  root.addEventListener('input', () => render(true));
  document.documentElement.append(host);
  window[key] = close;
  try {
    navigate();
    stopObserving = observe(window, info => {
      navigate();
      return market.start(info, performance.now());
    }, (request, body) => {
      navigate();
      if (market.accept(request, body, performance.now())) render(true);
    }, navigate);
    timer = setInterval(() => { navigate(); render(); }, 250);
  } catch {
    close();
    alert('The Temperature Market Analyzer could not attach to this page.');
  }
}
