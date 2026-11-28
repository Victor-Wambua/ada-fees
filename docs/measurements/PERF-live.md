# Performance (lab)

Measured by `npm run perf` against https://victor-wambua.github.io/ada-fees. Profile: mobile 412x823, CPU throttled 4x, Slow 4G (1.6 Mbit/s down, 150 ms round trip), cache off. Median of 3 runs (CLS is the worst run). These are lab numbers, not field data.
Sizes are gzip -9 of each response body (what a gzip-capable host sends). The "shell JS" column is the entry chunk only.

| Scenario | Total transfer | Shell JS | All JS loaded | SQLite WASM | Requests | LCP | CLS | Worst event (INP proxy) | Ready |
|---|---|---|---|---|---|---|---|---|---|
| Landing page, first load | 90.2 KB | 84.8 KB | 84.8 KB | 0 KB | 4 | 1.13 s | 0 | 0 ms | 1.1 s |  |
| Office sign-in, first load (loads the database engine) | 487.7 KB | 84.8 KB | 153.5 KB | 328.5 KB | 11 | 1.30 s | 0 | 40 ms | 1.3 s | 5.5 s |

Hosts contacted: victor-wambua.github.io.
Database start marks (ms since navigation, office run): {"ada:start":1941,"ada:engine-ready":3919,"ada:seeded":4861}.
