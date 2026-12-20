# Third-Party Notices

Scribo is distributed under the [MIT License](LICENSE). This file records the
licenses of third-party software used by the workspace.

## Runtime dependencies

The `@scribo/ooxml` runtime uses the following packages in shipped builds:

| Package                                                                     | Version constraint | License                 | Role / notes                                                                                                                                                                     |
| --------------------------------------------------------------------------- | ------------------ | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`fast-xml-parser`](https://github.com/NaturalIntelligence/fast-xml-parser) | `^5.10.1`          | MIT                     | XML parsing for OOXML parts. Copyright Amit Gupta.                                                                                                                               |
| [`jszip`](https://github.com/Stuk/jszip)                                    | `^3.10.1`          | MIT OR GPL-3.0-or-later | ZIP package reading and writing. Scribo uses and distributes it under the MIT option; the GPL-3.0-or-later alternative is not used. Copyright Stuart Knightley and contributors. |
| [`zod`](https://github.com/colinhacks/zod)                                  | `^4.3.6`           | MIT                     | Runtime contract/schema validation where the contracts/schema layer is included. Copyright Colin McDonnell.                                                                      |

All runtime dependencies are MIT-compatible. License texts for exact resolved
versions are available in each package's distribution (and in `node_modules`
after installation).

## Development tooling (not distributed)

Development-only tools are not part of Scribo's distributed library code:

| Tool                                           | License    | Role                                   |
| ---------------------------------------------- | ---------- | -------------------------------------- |
| [`bun`](https://bun.sh)                        | MIT        | Runtime, package manager and tests     |
| [`typescript`](https://www.typescriptlang.org) | Apache-2.0 | Type checking                          |
| [`prettier`](https://prettier.io)              | MIT        | Formatting                             |
| [`oxlint`](https://oxc.rs)                     | MIT        | Linting                                |
| `@types/bun`, `@types/node`                    | MIT        | Type declarations from DefinitelyTyped |

See each project's package for the exact license text. Development
dependencies account for their own transitive licenses and are not
redistributed as part of the Scribo library.
