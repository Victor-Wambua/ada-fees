# Performance (lab)

Measured by `npm run perf` against http://127.0.0.1:4817. Profile: mobile 412x823, CPU throttled 4x, Slow 4G (1.6 Mbit/s down, 150 ms round trip), cache off. Median of 3 runs (CLS is the worst run). These are lab numbers, not field data.
Sizes are gzip -9 of each response body (what a gzip-capable host sends). The "shell JS" column is the entry chunk only.

| Scenario | Total transfer | Shell JS | All JS loaded | SQLite WASM | Requests | LCP | CLS | Worst event (INP proxy) | Ready |
|---|---|---|---|---|---|---|---|---|---|
| Landing page, first load | 90.1 KB | 84.8 KB | 84.8 KB | 0 KB | 4 | 0.88 s | 0 | 0 ms | 0.9 s |  |
| Office sign-in, first load (loads the database engine) | 487.5 KB | 84.8 KB | 153.5 KB | 328.5 KB | 11 | 0.88 s | 0 | 48 ms | 0.9 s | 4.8 s |

Hosts contacted: 127.0.0.1:4817.
Database start marks (ms since navigation, office run): {"ada:start":1389,"ada:engine-ready":3174,"ada:seeded":4282}.
