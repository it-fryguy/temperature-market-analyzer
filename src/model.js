export const UNIT = 1_000_000;
export function money(value) {
  if (typeof value !== 'string' || !/^\d{1,4}(?:\.\d{1,6})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return Number(whole) * UNIT + Number(fraction.padEnd(6, '0'));
}

export function threshold(label) {
  const match = /^(Lower|Higher) than\s+(-?\d+(?:\.\d+)?)\s*°\s*F$/i.exec(label.trim());
  if (!match || !Number.isFinite(Number(match[2]))) return null;
  return { lower: match[1].toLowerCase() === 'lower', point: Number(match[2]) };
}

export function scenarios(contracts, temperature = null, observed = null) {
  const points = new Set(contracts.map(contract => contract.point));
  if (temperature !== null) points.add(temperature);
  const sorted = [...points].sort((a, b) => a - b);
  const outcomes = [
    { label: `Below ${sorted[0]}°F`, low: -Infinity, high: sorted[0] },
    ...sorted.flatMap((point, index) => {
      const next = sorted[index + 1] ?? Infinity;
      return [
        { label: `Exactly ${point}°F`, low: point, high: point },
        { label: next === Infinity ? `Above ${point}°F` : `Between ${point} and ${next}°F`, low: point, high: next },
      ];
    }),
  ];
  if (observed === 'low') return outcomes.filter(outcome => outcome.high <= temperature);
  if (observed === 'high') return outcomes.filter(outcome => outcome.low >= temperature);
  return outcomes;
}

export function wins(leg, scenario) {
  const exact = scenario.low === scenario.high;
  const yes = leg.lower
    ? exact ? scenario.high < leg.point : scenario.high <= leg.point
    : exact ? scenario.low > leg.point : scenario.low >= leg.point;
  return leg.side === 'yes' ? yes : !yes;
}

export function roundSettlementTemperature(value) {
  return Math.sign(value) * Math.round(Math.abs(value)) || 0;
}

export function projectedSettlement(observed, forecast, extreme) {
  const temperature = extreme === 'low' ? Math.min(observed, forecast) : Math.max(observed, forecast);
  return roundSettlementTemperature(temperature);
}

function fee(quantity, settings) {
  return Math.ceil((settings.fixed + quantity * settings.perContract) / 10_000) * 10_000;
}

export function evaluate(legs, outcomes, settings) {
  const investment = legs.reduce((total, leg) => total + leg.ask * leg.quantity + fee(leg.quantity, settings), 0);
  let minimumWithWinner = null;
  const results = outcomes.map(outcome => {
    const winners = legs.filter(leg => wins(leg, outcome));
    const payout = winners.reduce((total, leg) =>
      total + leg.quantity * UNIT - (settings.settlement ? fee(leg.quantity, settings) : 0), 0);
    const profit = payout - investment;
    if (winners.length) minimumWithWinner = Math.min(minimumWithWinner ?? Infinity, profit);
    return { label: outcome.label, profit, winnerCount: winners.length };
  });
  const worst = results.reduce((lowest, result) => Math.min(lowest, result.profit), Infinity);
  return { legs, investment, results, worst, minimumWithWinner };
}

export function meetsLimits(result, settings) {
  return result.investment <= settings.maximum && result.minimumWithWinner > 0 &&
    result.minimumWithWinner >= settings.minimum;
}

export function scan(sides, outcomes, settings, quantity, requiredTemperature = null) {
  const projected = { low: requiredTemperature, high: requiredTemperature };
  const eligible = sides.filter(side => requiredTemperature === null
    ? outcomes.some(outcome => wins(side, outcome)) : wins(side, projected));
  const matches = [];
  for (let first = 0; first < eligible.length; first++) {
    for (let second = first + 1; second < eligible.length; second++) {
      const legs = [eligible[first], eligible[second]].map(side => ({ ...side, quantity }));
      const result = evaluate(legs, outcomes, settings);
      if (!meetsLimits(result, settings)) continue;
      const best = result.results.reduce((highest, outcome) => Math.max(highest, outcome.profit), -Infinity);
      const bestWithOneWinner = result.results.reduce((highest, outcome) =>
        outcome.winnerCount === 1 ? Math.max(highest ?? -Infinity, outcome.profit) : highest, null);
      const netWithNoWinners = result.results.find(outcome => outcome.winnerCount === 0)?.profit ?? null;
      matches.push({ ...result, best, bestWithOneWinner, netWithNoWinners });
    }
  }
  return matches.sort((a, b) => (b.netWithNoWinners ?? 0) - (a.netWithNoWinners ?? 0) ||
    (b.bestWithOneWinner ?? -Infinity) - (a.bestWithOneWinner ?? -Infinity) ||
    a.investment - b.investment || a.best - b.best ||
    a.legs[0].point - b.legs[0].point || a.legs[1].point - b.legs[1].point);
}

function winningNet(ask, quantity, orderFee, settings) {
  return (UNIT - ask) * quantity - orderFee * (settings.settlement ? 2 : 1);
}

function sizeHedge(base, hedge, settings, minimum) {
  const budget = settings.maximum - base.investment;
  const costPerContract = hedge.ask + 2 * settings.perContract;
  const higherAsk = Math.max(...hedge.legs.map(leg => leg.ask));
  const margin = winningNet(higherAsk, 1, settings.perContract, settings);
  if (margin <= 0) return null;
  if (budget < 2 * settings.fixed) return null;
  const fixedFees = settings.fixed * (settings.settlement ? 2 : 1);
  let first = Math.floor(fixedFees / margin) + 1;
  let last = costPerContract > 0 ? Math.min(10_000, Math.floor((budget - 2 * settings.fixed) / costPerContract)) : 10_000;
  // Unrounded fees give necessary bounds. Check actual cent-rounded fees inside them.
  for (const [index, winners] of hedge.winners.entries()) {
    const orders = 2 + (settings.settlement ? winners : 0);
    const slope = winners * UNIT - hedge.ask - orders * settings.perContract;
    const needed = minimum - base.results[index].profit + orders * settings.fixed;
    if (slope > 0) first = Math.max(first, Math.ceil(needed / slope));
    else if (slope < 0) last = Math.min(last, Math.floor(needed / slope));
    else if (needed > 0) return null;
  }
  for (let quantity = first; quantity <= last; quantity++) {
    const orderFee = fee(quantity, settings);
    const investment = quantity * hedge.ask + 2 * orderFee;
    if (investment > budget) break;
    if (winningNet(higherAsk, quantity, orderFee, settings) <= 0) continue;
    const profits = hedge.winners.map((winners, index) => base.results[index].profit +
      winners * (quantity * UNIT - (settings.settlement ? orderFee : 0)) - investment);
    if (profits.every(profit => profit >= minimum)) return { quantity, investment, profits };
  }
  return null;
}

export function suggestStrategies(sides, temperatures, settings, quantity, observedOutcomes = null) {
  if (!temperatures.length) return [];
  const outcomes = temperatures.map(point => ({ low: point, high: point }));
  const eligible = observedOutcomes === null ? sides :
    sides.filter(side => observedOutcomes.some(outcome => wins(side, outcome)));
  const pairs = [];
  for (let first = 0; first < eligible.length; first++) {
    for (let second = first + 1; second < eligible.length; second++) {
      const legs = [eligible[first], eligible[second]];
      pairs.push({ first, second, legs, ask: legs[0].ask + legs[1].ask,
        winners: outcomes.map(outcome => legs.filter(leg => wins(leg, outcome)).length) });
    }
  }
  const minimum = Math.max(1, settings.minimum);
  const top = [];
  const baseOrderFee = fee(quantity, settings);
  function rank(pair, base, hedge = null, sizing = null) {
    const profits = sizing?.profits ?? base.results.map(result => result.profit);
    const investment = base.investment + (sizing?.investment ?? 0);
    const positions = [pair.first, pair.second].map(index => `${index}:${quantity}`);
    if (hedge) positions.push(...[hedge.first, hedge.second].map(index => `${index}:${sizing.quantity}`));
    const key = positions.sort().join(',');
    if (top.some(result => result.key === key)) return;
    top.push({ key, base: pair.legs, hedge: hedge?.legs, hedgeQuantity: sizing?.quantity, investment, profits,
      best: Math.max(...profits), worst: Math.min(...profits) });
    top.sort((a, b) => b.best - a.best || b.worst - a.worst || a.investment - b.investment);
    if (top.length > 3) top.pop();
  }
  for (const pair of pairs) {
    if (pair.legs.some(leg => winningNet(leg.ask, quantity, baseOrderFee, settings) <= 0)) continue;
    const base = evaluate(pair.legs.map(leg => ({ ...leg, quantity })), outcomes, settings);
    if (base.investment > settings.maximum) continue;
    if (base.worst >= minimum) {
      rank(pair, base);
      continue;
    }
    for (const hedge of pairs) {
      if (hedge.first === pair.first || hedge.first === pair.second ||
          hedge.second === pair.first || hedge.second === pair.second) continue;
      const sizing = sizeHedge(base, hedge, settings, minimum);
      if (sizing) rank(pair, base, hedge, sizing);
    }
  }
  return top;
}
