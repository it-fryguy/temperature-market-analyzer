# Temperature Market Analyzer

A local, dependency-free bookmarklet for comparing Buy YES and Buy NO asks in Robinhood daily temperature events.

## Install

Open **docs/index.html** in a desktop browser and follow the installation instructions. On mobile, use a copy of the installation page accessible to that browser, or transfer the contents of **docs/bookmarklet.txt** and edit a saved bookmark’s URL. The code starts with `javascript:`.

Open the Robinhood site, start the bookmarklet, and navigate to a temperature event in the same tab. If the panel is waiting for labels, click **Load labels** to make a single credential-free request to Robinhood’s public event endpoint. Quotes still come from requests the Robinhood page makes. A hard reload removes the bookmarklet. Click **Close** or run the same bookmark again to tear it down.

## Analyze

- The scanner checks pairs of distinct buy sides at the specified common quantity. It lists pairs that stay within the maximum upfront investment and meet the minimum net profit in every outcome where either leg wins. Each result shows the loss if neither leg can pay in an outcome.
- Enter a comparison temperature to see each pair’s net if settlement lands there. Forecast mode leaves all settlement outcomes in play. For a daily high or low event, observed mode treats the running extreme as a settlement bound, excludes sides that can no longer win, and recalculates the table over the remaining outcomes. With only an observation, enter it on the contract’s settlement scale. In observed mode, you can also enter the high or low forecast for the hours remaining. The scanner rounds the projected daily extreme to whole °F, with halves away from zero, and keeps only pairs where both legs win at that projection. The risk columns still use the outcomes allowed by the observed bound.
- Suggested strategy checks whole-degree settlements within 1°F of the forecast or projected settlement, after any observed bound. It fixes the starting pair at Quantity per leg and uses the smallest qualifying hedge, up to 10,000 contracts per hedge leg. Each leg must be able to earn a positive net when it wins at its modeled quantity, after fees. The calculator applies your profit target and investment limit to the combined position and ranks up to three strategies by best net, then by minimum net in the band.
- Enter quantities beside sides with a live ask or suggested limit to analyze an unequal or multi-leg portfolio. Expand a result to see net profit or loss for each settlement scenario.
- The fixed fee per order and fee per contract each default to $0.01. Both are editable. Each leg is treated as one order and its modeled fee rounds up to the next cent when necessary. The optional settlement fee applies the same schedule separately to winning legs.
- When one side shows `--`, the quote table can show a suggested limit equal to $1.00 minus the opposite side’s fresh ask plus $0.01, rounded up to a whole cent and capped at $0.99. For example, a $0.85 YES ask gives a $0.16 suggested NO limit. The portfolio, pair scanner, and strategy calculations use that limit until a live ask appears or the quote expires. An asterisk marks a pair leg priced at a suggested limit.
- Results assume all selected quantities fill at the live asks or suggested limits used in the calculation. Fill quantity and simultaneous fills are unknown.

## Limits

The parser supports strict “Lower than X°F” and “Higher than X°F” labels. It checks all open intervals and exact boundaries, with NO as the YES complement. Analysis pauses for unsupported label formats, unknown event metadata, or expired snapshots. Event isolation assumes a Robinhood event URL ending in `/prediction-markets/<slug>`, `/prediction-markets/events/<slug>`, `/prediction-markets/climate/events/<slug>`, or `/events/<slug>`, optionally followed by a slash. The public website can prefix these paths with `/us/en`. The implementation is tested against synthetic fixtures using the supplied schema. Automated multi-leg optimization is a later phase.

## Develop and distribute

Requires Node.js 22 or newer. Run `npm test` and `npm run build` from this directory. Source lives in **src/** and fixtures in **tests/fixtures/**. The build generates **docs/index.html** and **docs/bookmarklet.txt** from the same payload.

For GitHub Pages, put this project in a repository and configure Pages to serve **/docs** from the desired branch. The generated page is ready to serve as static files. This workspace includes no remote and has not been published.
