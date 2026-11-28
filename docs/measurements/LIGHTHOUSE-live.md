# Lighthouse (mobile)

Run by `npm run lighthouse` (Lighthouse 13.6.0) against https://victor-wambua.github.io/ada-fees. Mobile form factor, simulated throttling (Slow 4G, 4x CPU). Categories: performance, accessibility, best practices, SEO.

| View | Performance | Accessibility | Best practices | SEO | LCP | CLS | TBT | Total bytes |
|---|---|---|---|---|---|---|---|---|
| Landing page | 100 | 100 | 100 | 100 | 1.2 s | 0 | 0 ms | 95 KiB |
| Guided path | 100 | 100 | 100 | 100 | 1.2 s | 0 | 70 ms | 95 KiB |
| Parent sign-in (loads the database engine) | 94 | 100 | 100 | 100 | 1.6 s | 0 | 280 ms | 498 KiB |
| Office sign-in (loads the database engine) | 94 | 100 | 100 | 100 | 1.2 s | 0 | 300 ms | 491 KiB |

- Landing page: audits scoring below 0.9: unused-javascript (0), cache-insight (0), network-dependency-tree-insight (0), render-blocking-insight (0.5)
- Guided path: audits scoring below 0.9: unused-javascript (0), cache-insight (0), network-dependency-tree-insight (0), render-blocking-insight (0.5)
- Parent sign-in (loads the database engine): audits scoring below 0.9: total-blocking-time (0.8), max-potential-fid (0.76), interactive (0.79), mainthread-work-breakdown (0), bootup-time (0), valid-source-maps (0), unused-javascript (0), cache-insight (0), network-dependency-tree-insight (0), render-blocking-insight (0.5)
- Office sign-in (loads the database engine): audits scoring below 0.9: total-blocking-time (0.79), max-potential-fid (0.66), interactive (0.84), mainthread-work-breakdown (0), bootup-time (0), valid-source-maps (0), unused-javascript (0), cache-insight (0), network-dependency-tree-insight (0), render-blocking-insight (0.5)
