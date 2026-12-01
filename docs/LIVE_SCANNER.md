# Live trade scanner (December 2026)

Open the Trade Scanner tab or use the prominent Open live trade scanner button.
No API key is needed for the existing public analysis service. Optional private
brokerage/options settings are collapsed and shown only when relevant. Private
endpoints remain protected; no account secret is exposed. Free external options
reference tools remain linked, not scraped.

The scanner is long-only, includes the permanent core watchlist in every scan,
and adds a curated US list, TSX list or up to 50 custom symbols as selected.
Core-only mode is available. This is not a comprehensive exchange-wide screen.
It downloads daily OHLCV, requires the last completed exchange session and 200
valid bars (65 for newer DRAM and SKHY listings; shorter history is labeled),
checks recent calendar coverage and liquidity, and applies fixed bullish
momentum, relative-strength, EMA trend, breakout/retest/pullback/base rules.
Conditional stops and targets are based on prior structure or explicitly
labeled 2R projections. Cost assumption: 20 bps round trip, minimum 2R after cost,
maximum 9% entry-to-stop risk before rounding. First observed resistance must
not block the 2R target. Second exit is an optional observed higher resistance.

Only current regular-session completed one-minute observations <=5 minutes old
are admitted. Missing session coverage, prior stop/target touches, chasing above
the zone, or prices too far below entry are excluded. Closed markets return no
live candidates. The display hides aged rows and can refresh every five minutes
while visible. At most 20 are returned; no padding. Data is unofficial Yahoo,
not a licensed guaranteed real-time exchange feed or executable quote.
No new API keys, accounts, paid hosting, or redistribution entitlement claimed.

The score is a deterministic rule-ranking heuristic, not an estimated win
probability or proven trading edge. Click a ticker for fundamentals and technical
research, or AI check for the existing Chronos-2 model. Options, news and AI are
not blended into scores without prospective evidence. No automatic trades.

## Exact conditional order parameters

A qualifying row now opens a prominent trade-plan card above the table. The selected symbol has a conditional buy-limit ceiling (or stop-limit trigger and ceiling for a waiting setup), protective stop trigger and first take-profit limit. Target 2 is an alternative level; the hypothetical bracket exits all shares at target 1 or the stop. The ticket expires with the minute observation or market close. Verify live broker quotes and catalysts independently. Optional whole-share arithmetic requires the user's own maximum planned loss and cash in the quote currency; no default allocation or leverage, no broker order submission. Stops, fills, and modeled costs are not guaranteed. No ticket is generated for a stale or unqualified setup. The coverage summary explicitly distinguishes failed daily filters, current intraday exclusions, and unavailable data.

## Permanent core watchlist

NVDA, MRVL, LITE, MU, SNDK, AVGO, AMAT, CIFR, IREN, DRAM, QQQ, SPY, COHR, NBIS, ANET, BE, WDC, ALAB, VRT, LRCX, INTC, SKHY, HOOD, COIN, QCOM, META, GOOGL, GOOG, MSFT, IBM, APP, AMZN, ASML, TSLA, CRWV, NOW, ORCL, AEHR, CRDO, GEV.

Every scope includes these 40 distinct tickers, in the supplied order, without duplication. The broader US list remains available. Even a core ticker with no qualifying daily setup receives a current-session minute-data request while its exchange is open. The coverage panel reports each symbol's history and intraday status; failed or expired observations do not generate trade tickets. DRAM is the Roundhill Memory ETF (Cboe listed April 2, 2026); SKHY is SK hynix's Nasdaq listing (regular trading July 13, 2026). Short-history exception affects the minimum daily bars only, not trend, liquidity, entry, risk/reward or freshness filters. Sources: https://www.cboe.com/us/equities/listings/listed_products/symbols/DRAM/ and https://www.nasdaqtrader.com/TraderNews.aspx?id=DTN2026-11 .
