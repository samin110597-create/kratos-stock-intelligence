# Unified research and private options — December 2026

Current analysis uses the existing hosted Python API. The new KRATOS-UNIFIED-1.0
daily model is a fixed ridge regression with price-only causal inputs, horizon
embargo, nonoverlapping origins, disjoint calibration/evaluation windows,
baseline comparisons, stability and empirical interval checks. 1/5/20 session
forecasts are withheld if research gates fail. The model is not promoted for
production trading: revised history is not point-in-time and an independent
forward ledger is still needed for this new model. Other tools remain separate
research context with zero forecast weight. No claimed improvement in returns.

Private options / quote routes require the existing KRATOS_ACCESS_TOKEN on a
public host. They are read-only; no order endpoints, secrets in JS, storage, or
public Pages publication. Set secrets in Hugging Face Space settings, not Git:

- KRATOS_ACCESS_TOKEN: a strong random personal access token for the owner.
- Optional TRADIER_ACCESS_TOKEN and TRADIER_DATA_MODE=sandbox (default) or brokerage:
  authorized personal account data. Sandbox delayed; brokerage data described as
  real-time by vendor, not independently verified account entitlement.
- Optional APCA_API_KEY_ID and APCA_API_SECRET_KEY: personal Alpaca IEX trade
  cross-check only. IEX is not consolidated. No paid feed is selected.

In KRATOS enter the private KRATOS token (not market-data provider credentials),
select Institutional / Options, choose source and expiration count, then
calculate. Yahoo options use last completed daily close; Tradier uses timestamped
account-reported trade. Options open interest timing and actual dealer signs are
unknown. Exposure scenario and gross concentrations are not observed flows.
Greeks computed independently; no synthetic IV fallback. Missing expiration
coverage is labeled. No guaranteed real-time or all-ticker coverage.

Obelion and TerraShade are external reference links only. Their terms prohibit
scraping. No data or code extracted or republished.
https://obelion.net/terms
https://terrashade.onrender.com/terms
https://docs.tradier.com/brokerage-api/market-data
https://docs.alpaca.markets/us/docs/about-market-data-api

The production deploy workflow now requires a fresh response and the new
unified model version for NVDA, GOOG, RY.TO and AAPL. HTTP 200 is not evidence
of a profitable model or guaranteed tick-level exchange data.
