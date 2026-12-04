# Temperature Market Analyzer design

## Scope

A self-contained bookmarklet observes successful quote and event responses the current Robinhood page already requests. It clones matching fetch responses and reads matching XHR responses after completion. The optional Load labels button sends one credential-free GET to Robinhood’s public event endpoint. The bookmarklet collects no credentials, stores no data outside the page session, and cannot place orders. Running it again removes the UI and disables its observers.

## Market state

Use exact endpoint matching and ignore order-form requests. Keep up to 32 event routes’ worth of observed metadata in memory and match it by the response’s event slugs, or by the request slug when the response provides none. This retains metadata prefetched within the same tab. On navigation restore matching labels and clear quotes and selected legs. If metadata is missing, offer Load labels and cancel any pending label request on navigation or teardown. Require the requested ID set and returned ID set to match metadata exactly, with one well-formed entry per contract. Null asks are valid and unavailable. Reject stale completions using request start order and expire quotes after five seconds from request start. Incomplete responses never refresh a snapshot.

## Payoff and fees

Accept strict lower/higher temperature labels on one Fahrenheit scale. Require every label to parse before analysis. Enumerate the open intervals and exact boundary points over the real-valued settlement domain. YES pays one dollar when its condition is true. NO pays one dollar otherwise. This conservative domain includes any integer settlement and makes no assumptions about rounding by the venue.

Use integer microdollars and whole contracts. Apply a configurable fixed per-order fee and per-contract fee, round each leg's fee up to a cent, and optionally apply the same schedule to winning legs at settlement. Compare the upfront investment limit and the minimum net profit across outcomes with at least one winning leg after modeled fees. Report worst-case net across all outcomes, including those with no winners. A zero-fee default is a scenario assumption. Ask size, executable liquidity, and simultaneous fills are unknown.

Scan distinct equal-quantity side pairs at a user-selected quantity. Evaluate manual portfolios with independent quantities, including more than two legs. Automated multi-leg optimization is deferred until its constraints and results can be validated.

## Acceptance criteria

- Synthetic tests verify threshold equality, NO complements, fee rounding, budget/profit filters, and manual portfolios.
- Synthetic tests verify exact endpoint filtering, complete snapshots, nulls, ordering, route changes, and expiry.
- Installation page and generated payload ship together in docs/ for GitHub Pages. No publishing is performed.
- Desktop sidebar and mobile bottom sheet both expose quote status, scanner, manual quantities, and teardown.
