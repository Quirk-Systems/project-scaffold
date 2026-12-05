# December 5 dependency reconciliation

The production audit on main `1e04dfc91941905fff7312403bf0817eb2768c0f` returned 15 advisories. Draft #137 already includes the coordinated Zod 4 migration from #153 and the supported runtime and testing changes from #149. The existing Next.js 16.4.6 repair at `d14da5a0ad97e7bb997c862840f477985e9e5ff8` leaves two DOMPurify findings in its production lockfile. This revision retains that repair, raises DOMPurify to 3.5.1 and reconciles the package and workflow updates below. Bun 1.4.3 resolves the combined graph from the single tracked `bun.lock`. The evidence receipt records the tested revision and commands.

## Application exposure

- **Next.js server features.** The App Router pricing module `src/app/pricing/actions.ts` declares server actions. `next.config.ts` uses the default image configuration. The middleware matcher explicitly excludes the built-in image endpoint. Both main and the repair lock sharp 0.35.5, which meets the vendor workaround for the image RCE. The application source and config contain no cache-component opt-in, `use cache` directive, or `unstable_cache` call. The selected asset media handler redirects to a signed URL. The inspection establishes source and configuration coverage only. Actual deployment platform, external inputs and downstream configuration require deployment-specific evidence.
- **DOMPurify.** The application initializes the PostHog browser provider when a runtime key exists. The locked posthog-js 1.435.8 product-tour renderer calls DOMPurify on rendered content and configures ADD_TAGS and ADD_ATTR. Its call site does not enable the SAFE_FOR_TEMPLATES, XHTML, in-place or shadow-root modes described by the advisories. Product-tour activation and external dashboard configuration depend on the consuming project.
- **Zod.** The framework validates request bodies, auth inputs and runtime configuration. The conversation compiler validates a bounded artifact array. The existing `src/lib/quirk/http.test.ts` regression checks early rejection of bounded arrays. The reconciled lock resolves Zod 4.6.7 throughout the peer graph, preserving the coordinated resolver, T3 Env and schema changes in #153.
- **Developer tools.** ESLint pulls in cross-spawn. React Email's local preview tooling pulls in Socket.IO, Engine.IO and ws. Glob and the modern minimatch paths serve preview and lint tooling. The lock retains the older ESLint-compatible minimatch 3.1.5 on its separate path. Patched resolutions cover the developer graph as well as the production graph.

## Advisory ranges on the installed major lines

Ranges and first fixed releases come from each GitHub-reviewed record. The last column is the new locked version on the affected path. The first 15 entries came from main's production audit. The remaining 11 came from the full audit while reconciling the development tree.

| Upstream advisory                                                        | Package     | Affected range         | First fixed | Locked  |
| ------------------------------------------------------------------------ | ----------- | ---------------------- | ----------- | ------- |
| [GHSA-cg2g-xh64-v4q7](https://github.com/advisories/GHSA-cg2g-xh64-v4q7) | dompurify   | `>= 3.4.4, <= 3.4.16`  | 3.4.17      | 3.5.1   |
| [GHSA-c6gr-qvv4-5v3f](https://github.com/advisories/GHSA-c6gr-qvv4-5v3f) | dompurify   | `<= 3.4.16`            | 3.4.17      | 3.5.1   |
| [GHSA-mrv2-3pqr-j5jr](https://github.com/advisories/GHSA-mrv2-3pqr-j5jr) | dompurify   | `<= 3.4.16`            | 3.4.17      | 3.5.1   |
| [GHSA-qm7q-q8h9-jg8q](https://github.com/advisories/GHSA-qm7q-q8h9-jg8q) | dompurify   | `< 3.4.18`             | 3.4.18      | 3.5.1   |
| [GHSA-hrxw-jjj6-2g2j](https://github.com/advisories/GHSA-hrxw-jjj6-2g2j) | dompurify   | `< 3.5.0`              | 3.5.0       | 3.5.1   |
| [GHSA-p3m5-59mp-jv5r](https://github.com/advisories/GHSA-p3m5-59mp-jv5r) | next        | `>= 16.0.0, <= 16.4.0` | 16.4.1      | 16.4.6  |
| [GHSA-2464-fhr4-w9xw](https://github.com/advisories/GHSA-2464-fhr4-w9xw) | next        | `>= 16.0.0, <= 16.4.0` | 16.4.1      | 16.4.6  |
| [GHSA-673q-mjm6-r5xr](https://github.com/advisories/GHSA-673q-mjm6-r5xr) | next        | `>= 16.0.0, <= 16.4.0` | 16.4.1      | 16.4.6  |
| [GHSA-mfr8-8qww-v76h](https://github.com/advisories/GHSA-mfr8-8qww-v76h) | next        | `>= 16.3.0, <= 16.4.4` | 16.4.5      | 16.4.6  |
| [GHSA-vc7v-qv4w-wrv8](https://github.com/advisories/GHSA-vc7v-qv4w-wrv8) | next        | `>= 16.2.0, <= 16.4.4` | 16.4.5      | 16.4.6  |
| [GHSA-7qx7-33qx-rqx2](https://github.com/advisories/GHSA-7qx7-33qx-rqx2) | next        | `>= 16.0.0, <= 16.4.4` | 16.4.5      | 16.4.6  |
| [GHSA-f3mh-rxg3-f5g2](https://github.com/advisories/GHSA-f3mh-rxg3-f5g2) | next        | `>= 16.0.0, <= 16.4.4` | 16.4.5      | 16.4.6  |
| [GHSA-pc58-hwjq-p385](https://github.com/advisories/GHSA-pc58-hwjq-p385) | next        | `>= 16.0.0, <= 16.4.4` | 16.4.5      | 16.4.6  |
| [GHSA-rhh4-g77r-r9qj](https://github.com/advisories/GHSA-rhh4-g77r-r9qj) | next        | `>= 16.0.0, <= 16.4.4` | 16.4.5      | 16.4.6  |
| [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) | zod         | `< 4.6.6`              | 4.6.6       | 4.6.7   |
| [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) | cross-spawn | `>= 7.0.0, < 7.1.0`    | 7.1.0       | 7.1.2   |
| [GHSA-m6qr-m48x-3xhh](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) | cross-spawn | `>= 7.0.4, < 7.1.0`    | 7.1.0       | 7.1.2   |
| [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f) | cross-spawn | `>= 7.0.0, < 7.1.1`    | 7.1.1       | 7.1.2   |
| [GHSA-v775-f652-7rv6](https://github.com/advisories/GHSA-v775-f652-7rv6) | engine.io   | `< 6.6.12`             | 6.6.12      | 6.6.13  |
| [GHSA-c8pq-854x-25q2](https://github.com/advisories/GHSA-c8pq-854x-25q2) | engine.io   | `< 6.6.13`             | 6.6.13      | 6.6.13  |
| [GHSA-qxr8-q827-836c](https://github.com/advisories/GHSA-qxr8-q827-836c) | glob        | `>= 13.0.5, <= 14.0.5` | 14.0.6      | 14.0.7  |
| [GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) | glob        | `<= 14.0.5`            | 14.0.6      | 14.0.7  |
| [GHSA-cf2h-pxjq-68xw](https://github.com/advisories/GHSA-cf2h-pxjq-68xw) | minimatch   | `>= 11.0.0, <= 11.0.6` | 11.0.7      | 11.0.10 |
| [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) | minimatch   | `>= 7.4.0, <= 11.0.7`  | 11.0.8      | 11.0.10 |
| [GHSA-hqmv-qgp3-jx75](https://github.com/advisories/GHSA-hqmv-qgp3-jx75) | minimatch   | `>= 11.0.3, <= 11.0.7` | 11.0.8      | 11.0.10 |
| [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) | ws          | `>= 8.0.0, < 8.23.0`   | 8.23.0      | 8.23.1  |

## Existing pull requests

| Pull requests             | Combined disposition                                                                                                                                                                                                                                                          |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #142 and #153             | #142's 16.4.0 remains in both critical Next.js ranges. #153's 16.4.3 still falls in the six 16.4.4-and-earlier ranges. The repair branch supplies Next.js and eslint-config-next 16.4.6.                                                                                      |
| #65 and #149              | The supported Node matrix and the newer testing group from #149 are already in the ancestry of #137. Applying #65 would downgrade the Vitest line.                                                                                                                            |
| #83 and #131              | Both propose the same T3 Env 0.13.11 target. #153 incorporates it together with Zod 4, the record schema migrations and the matching form resolver.                                                                                                                           |
| #134                      | The inherited manifest and lock already satisfy YAML 2.9.1.                                                                                                                                                                                                                   |
| #147, #148, #150 and #151 | Combine react-separator 1.2.0, react-query 5.104.3, Node typings 26.6.5 and posthog-node 5.56.2 in the same lock.                                                                                                                                                             |
| #159 and #160             | Combine Prettier 3.10.1 and eslint-config-prettier 10.1.9 with React and React DOM 19.3.1 and matching React typings 19.3.3.                                                                                                                                                  |
| #92 and #94               | Upgrade the Commitlint CLI and conventional config together to 21.2.2. Both declare Node >=22.12.0, below the scaffold's supported minimum 22.22.2.                                                                                                                           |
| #124, #139, #140 and #157 | Reconcile checkout 7.0.1, upload-artifact 7.0.2, setup-node 7.1.0 and TruffleHog 3.100.1 across their actual callers. The scanner binary version and regression assertion agree with its action tag. The previous independent scan condition and permissions remain in force. |
| #70, #93 and #103         | These update independent interfaces: Vite's path-resolution plugin, the Anthropic SDK and Lefthook respectively. Each keeps its own review branch. Their proposed versions are outside this combined state.                                                                   |

The action commits match the upstream release tags. For review, run a frozen install, both audits, the Commitlint smoke check and the application validation suite against the subject specified by the receipt. The pull requests in the table retain their individual review state.
