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
