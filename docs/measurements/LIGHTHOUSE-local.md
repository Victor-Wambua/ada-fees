# Lighthouse (mobile)

Run by `npm run lighthouse` (Lighthouse 13.6.0) against http://127.0.0.1:4817. Mobile form factor, simulated throttling (Slow 4G, 4x CPU). Categories: performance, accessibility, best practices, SEO.

| View | Performance | Accessibility | Best practices | SEO | LCP | CLS | TBT | Total bytes |
|---|---|---|---|---|---|---|---|---|
| Landing page | 100 | 100 | 100 | 100 | 0.8 s | 0 | 0 ms | 94 KiB |
| Guided path | 100 | 100 | 100 | 100 | 1.5 s | 0 | 0 ms | 94 KiB |
| Parent sign-in (loads the database engine) | 93 | 100 | 100 | 100 | 1.8 s | 0 | 290 ms | 495 KiB |
| Office sign-in (loads the database engine) | 95 | 100 | 100 | 100 | 0.8 s | 0 | 260 ms | 488 KiB |

- Landing page: audits scoring below 0.9: unused-javascript (0.5), network-dependency-tree-insight (0), render-blocking-insight (0)
- Guided path: audits scoring below 0.9: unused-javascript (0), network-dependency-tree-insight (0), render-blocking-insight (0)
- Parent sign-in (loads the database engine): audits scoring below 0.9: total-blocking-time (0.79), max-potential-fid (0.72), interactive (0.8), mainthread-work-breakdown (0), bootup-time (0), valid-source-maps (0), unused-javascript (0), network-dependency-tree-insight (0), render-blocking-insight (0)
- Office sign-in (loads the database engine): audits scoring below 0.9: total-blocking-time (0.83), max-potential-fid (0.78), interactive (0.81), mainthread-work-breakdown (0), bootup-time (0), valid-source-maps (0), unused-javascript (0.5), network-dependency-tree-insight (0), render-blocking-insight (0)
