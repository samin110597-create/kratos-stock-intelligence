# KRATOS advanced forecasting: Chronos-2

Full Amazon Chronos-2, 120M parameters, Apache 2.0:
https://huggingface.co/amazon/chronos-2
Pinned revision 29ec3766d36d6f73f0696f85560a422f50e8498c and
chronos-forecasting 2.3.2. Actual weights load lazily on CPU on the existing
Hugging Face Space. No paid hardware or external inference endpoint. A separate
one-request worker and daily-input cache protect the regular analysis endpoint.
First load can be slow; failure is explicit; no hidden substitute is called Chronos.

Use any current supported ticker with >=256 valid daily bars, then Dashboard or
Forecast & Plan -> Run advanced AI forecast. The initial model is a challenger to
the existing KRATOS ridge model. No automatic trading, position sizing, or
unverified model confidence. The model predicts 1/5/20 trading session log-close
quantiles with past-only log range and close/open covariates. Each historical task
is separate, with cross-learning across origins explicitly disabled. No current
options/fundamentals/news are inserted into historical features.

Origins follow public weight release October 30, 2025 and are nonoverlapping
within each horizon. Maximum 64/48/24 origins, split into calibration and
evaluation; minimum 20 in each. The 20-session model may have too few origins.
Gates compare median error to no-change, expanding mean and the existing ridge
on the exact same origins. Earlier interval misses calibrate the q10-q90 band;
later outcomes score coverage. Direction, half-sample stability, and a fixed
long/flat next-open-to-target-close simulation must also pass. Assumptions: 40 bps
forecast hurdle; 20 bps round-trip cost; at least 8 selected trades; net mean
must exceed cash and always-long. Costs are hypothetical, not fills. Gates are
retrospective and cannot establish future profitability. Model forecasts are
withheld when insufficient or failed, not fabricated. Options remain context only.

The browser keeps immutable issue entries only if the qualified model response
is actually received before the next exchange session opens; later completed
daily observations record outcomes separately. Revised origin close mismatch
blocks scoring. This is local browser evidence, not a tamper-proof shared ledger;
clearing browser data loses it. No private data is copied to GitHub.

Deployment acceptance calls the actual hosted model on AAPL, verifies model and
revision, nonzero historical inference, and gated output contract. Mock unit
tests only verify logic, not model performance. General time-series benchmarks
do not establish stock alpha. No financial advice or guarantees.
