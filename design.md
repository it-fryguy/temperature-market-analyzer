# Temperature Market Analyzer design

## Purpose and scope

The Analyzer is a dependency-free bookmarklet for comparing Buy YES and Buy NO positions in Robinhood daily temperature markets. It evaluates payoff, fees, and capital required using the quotes visible to the current tab. The bookmarklet runs in the page session, keeps its state in memory, and does not place orders. Setup and usage are covered in the README and installer.

## Components

| File | Responsibility |
| --- | --- |
| `src/observe.js` | Observe matching fetch and completed XHR responses, track navigation, and restore the original browser methods on teardown. |
| `src/market.js` | Recognize event routes, validate labels and quote snapshots, track freshness, and calculate suggested limit prices. |
| `src/model.js` | Parse strikes, enumerate settlement scenarios, evaluate payoffs, scan pairs, and size suggested hedges. |
| `src/bookmarklet.js` | Render the Shadow DOM panel, manage input and selection state, and display results. The panel is a sidebar on desktop and a bottom sheet on narrow screens. |
| `build.js` | Generate the installer and text bookmarklet with the same bundled payload. |

## Quote and event state

The observer reads successful responses to matching GET requests already made by the Robinhood page. Quote matching requires the exact Robinhood API quote path and excludes order-form requests. **Load labels** can make one credential-free GET to the public event endpoint. Navigation or teardown cancels an outstanding label request. Running the bookmarklet again or selecting **Close** removes the panel and its observers.

The market model caches up to 32 event slugs in memory. It uses the aliases returned by the event response or the request slug when aliases are absent. Navigation restores matching cached labels and clears current quotes and selected quantities. Compact labels such as `<47` are normalized for daily Climate temperature events only when the description confirms the same direction, threshold, and Fahrenheit scale.

Both the requested and returned contract ID sets must match the active metadata exactly. Null asks represent unavailable sides. Snapshots expire five seconds after request start. Completions from an earlier route or superseded request are discarded. Incomplete responses cannot refresh a snapshot.

When an ask is missing and the opposite ask is strictly between $0 and $1, the model estimates a suggested limit as $1 minus the opposite ask plus $0.01, rounded up to a cent and capped at $0.99. A live ask takes precedence. Manual portfolios, the pair scanner, and strategy suggestions can use the estimated limit while its snapshot is fresh. The pair table marks affected legs with an asterisk. Calculations assume the modeled quantities fill at the selected prices. Available size and simultaneous fills are unknown.

## Settlement and fees

The model accepts strict lower-than and higher-than Fahrenheit strikes. It requires every label to parse before analysis. It evaluates open intervals and exact boundaries, including the ranges outside the outer strikes. YES pays $1 per winning contract and NO is the exact complement. At a strike, a strict YES condition is false. General risk calculations use this full settlement domain, subject to any observed bound.

Prices and fees use integer microdollars. The default fixed fee is $0.01 per order and the default variable fee is $0.01 per contract. These are editable modeling inputs. Each leg is modeled as one order, and its fixed-plus-variable fee rounds up to the next cent. Optional settlement fees use the same schedule on winning legs and are off by default. Upfront investment is the purchase cost plus entry fees. Net is payout minus investment and any settlement fees.

## Temperature inputs

- **Forecast:** The entered temperature adds a comparison result to the pair table. The pair and manual portfolio risk calculations retain the full settlement domain.
- **Observed daily extreme:** A running low is an upper bound and a running high is a lower bound on settlement. With an observation alone, the input is used as entered on the contract settlement scale.
- **Observed extreme with a rest-of-day forecast:** Project the lower of the two inputs for a daily low, or the higher for a daily high. Round the projection and the observed bound to whole Fahrenheit degrees, with halves away from zero. The scanner requires both legs to win at the projection. Risk calculations remain bounded by the observation.

## Analysis functions

- **Manual portfolio:** Evaluate independently selected whole quantities from 0 to 10,000 per side. Show net by scenario and flag whether the overall position meets the configured investment and profit limits.
- **Pair scanner:** Evaluate every pair of distinct eligible buy sides at the same quantity. The defaults are one contract per leg, $100 maximum investment, and $0.01 minimum net. A pair qualifies if it stays within the budget and clears both a positive net and the selected minimum in every scenario with at least one winner. Report best net, highest net with exactly one winner, and net if neither wins, where applicable. Sort by the highest no-winner net, highest one-winner net, lowest investment, lowest best net as the next tie-breaker, and then the two strike temperatures. The sort treats an absent no-winner scenario as zero and an absent one-winner scenario as last.
- **Suggested strategy:** Round the forecast or projected settlement to a whole degree and test that point and the two adjacent whole degrees. Apply the observed bound where relevant. Start with two distinct sides at the selected quantity. If the starting pair misses the band-wide target, try a disjoint two-side hedge with the smallest qualifying common quantity up to 10,000 per hedge leg. Each leg must have positive standalone net when it wins at its modeled quantity. Evaluate the combined position against the upfront budget and a positive minimum net at every point in the band. Return up to three distinct strategies ranked by highest best net, then highest minimum net, then lowest upfront investment. This search is limited to a starting pair and an optional hedge pair.

## Verification

The automated tests cover threshold equality and NO complements, cent-rounded fees, manual portfolios, pair filters and ordering, observed bounds, rest-of-day projections, hedge sizing and ranking, suggested limits, and quote lifecycle. The distribution test checks that the generated installer and text bookmarklet contain the same executable payload. Run `npm test` from the Analyzer project.
