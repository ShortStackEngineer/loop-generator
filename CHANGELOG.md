# Changelog

## [0.3.0](https://github.com/ShortStackEngineer/loop-generator/compare/v0.2.0...v0.3.0) (2026-12-21)


### ⚠ BREAKING CHANGES

* **spec:** specs that relied on the implicit defaults change behaviour. A run whose checks pass before any agent work now fails with `baseline-vacuous` instead of succeeding with a warning; set `limits.baseline: false` (or pass --skip-baseline) for side-effecting checks. A mid-run edit of the spec or of a check's test files now fails the run instead of warning; set `specGuard: warn` / `evaluatorGuard: warn` to restore the old behaviour.

### Features

* add `loopgen batch` for running a punch list of loop specs ([ff8a6a8](https://github.com/ShortStackEngineer/loop-generator/commit/ff8a6a83118908c14c9cfc24785d6e0a4b8194e3))
* add `loopgen batch` for running a punch list of loop specs ([4a40afb](https://github.com/ShortStackEngineer/loop-generator/commit/4a40afbd22539eb937e201baedbaacabb51df0c9))
* add grok driver for xAI Grok Build CLI (headless -p) ([63912e6](https://github.com/ShortStackEngineer/loop-generator/commit/63912e6eb80b821652255b267ec7181e4c25d3d8))
* add loops/ dog-food library for bug, greenfield, and refactor work ([#45](https://github.com/ShortStackEngineer/loop-generator/issues/45)) ([8ff5eef](https://github.com/ShortStackEngineer/loop-generator/commit/8ff5eeffb5f266f817603c79dc5e0f78b1fdec29))
* add post-green adversarial falsification and loopgen promote ([#60](https://github.com/ShortStackEngineer/loop-generator/issues/60)) ([135bf1f](https://github.com/ShortStackEngineer/loop-generator/commit/135bf1fbab1a2db6f87807330680f905a7139abf))
* cite a prior run's lesson when a spec repeats it ([#56](https://github.com/ShortStackEngineer/loop-generator/issues/56)) ([a066845](https://github.com/ShortStackEngineer/loop-generator/commit/a0668458e5474f3442e7bedef26816fd2c759647))
* **cli:** add `generate --verify` and safer generated defaults ([b2a3813](https://github.com/ShortStackEngineer/loop-generator/commit/b2a3813835266ccd1cc4c8f7b7b4a0eb53d07d4c))
* **cli:** ship loopgen prepare and an offline retry walkthrough ([#71](https://github.com/ShortStackEngineer/loop-generator/issues/71)) ([b25a735](https://github.com/ShortStackEngineer/loop-generator/commit/b25a735c60a5fe5fa4d6165ebe693d6f3da9b364))
* **drivers:** add AgentEvent emit seam and shared CLI plumbing ([f0527e7](https://github.com/ShortStackEngineer/loop-generator/commit/f0527e79b8cc22aa8146dd0f9c82c6f39d96135b))
* **drivers:** add Antigravity and support Cursor across the Grok CLI transition ([#66](https://github.com/ShortStackEngineer/loop-generator/issues/66)) ([3358fdf](https://github.com/ShortStackEngineer/loop-generator/commit/3358fdf2fdbe270ba5aa7b00b264623a19fc5d24))
* **drivers:** add github-copilot agent driver ([5d0a042](https://github.com/ShortStackEngineer/loop-generator/commit/5d0a04248c256eba68cd62be6a7b9068c37305d4))
* **drivers:** add opencode agent driver ([f0dc58b](https://github.com/ShortStackEngineer/loop-generator/commit/f0dc58b2e06356c5ef70709ea9dbf11fe4a8a311))
* **drivers:** support ACP v1 agents over stdio and spec-based conformance ([#65](https://github.com/ShortStackEngineer/loop-generator/issues/65)) ([67cb47f](https://github.com/ShortStackEngineer/loop-generator/commit/67cb47f71c6518842e69e33a3326a705b8a53024))
* **engine:** diff feedback, off-git trust warnings, and cost/token budgets ([89c6e63](https://github.com/ShortStackEngineer/loop-generator/commit/89c6e633ffdeed49ecd19520099805538f108e50))
* **engine:** enforceable baseline + spec-tamper policy (trust guards) ([224a141](https://github.com/ShortStackEngineer/loop-generator/commit/224a141b22df4bd97896a08f63579137fd06772f))
* **engine:** evaluator-integrity guard ([0f7134f](https://github.com/ShortStackEngineer/loop-generator/commit/0f7134f3ea8fa68de01734c7b00fdd861aa038e6))
* **engine:** run evaluators sequentially by default (evaluation.concurrency) ([b7ce670](https://github.com/ShortStackEngineer/loop-generator/commit/b7ce670b048c3ae3341b4bb3e6410b85f8c07117))
* gate loopgen run on an opt-in check-validation manifest ([#52](https://github.com/ShortStackEngineer/loop-generator/issues/52)) ([63c503f](https://github.com/ShortStackEngineer/loop-generator/commit/63c503f524c8e15221d7c417e9c8e04219e787c4))
* git run checkpoints and plug-in-resolution lint rules ([#37](https://github.com/ShortStackEngineer/loop-generator/issues/37)) ([f6d1a2a](https://github.com/ShortStackEngineer/loop-generator/commit/f6d1a2aaf3da9546641a3bd8f399ab0a59ac6701))
* **lint:** add `loopgen lint` + run-path workspace preflight (Layer 0) ([9d12455](https://github.com/ShortStackEngineer/loop-generator/commit/9d1245552ad3bf18964ae5a37882ac985cb170c8))
* make local inference a first-class OpenCode path ([#48](https://github.com/ShortStackEngineer/loop-generator/issues/48)) ([45e6d0e](https://github.com/ShortStackEngineer/loop-generator/commit/45e6d0e9a35da06b6354dbafe08d8cd4df2ef678))
* map each changed path to the run that wrote it ([#54](https://github.com/ShortStackEngineer/loop-generator/issues/54)) ([d380007](https://github.com/ShortStackEngineer/loop-generator/commit/d380007b2aebf1f62d926c90e6a94d9b3f6ab3cd))
* **observability:** add Stage-1 trace recorder and JSONL sink ([e7a6c6e](https://github.com/ShortStackEngineer/loop-generator/commit/e7a6c6e42691b4d40afb348c2f600bb5b44287a1))
* **observers:** add the Observer plug-in point with jsonl + OTLP built-ins ([3a5707c](https://github.com/ShortStackEngineer/loop-generator/commit/3a5707ce49eff1824bc42f2a8e7541ba797bd890))
* **observers:** nest agent turns as spans under each iteration ([553b871](https://github.com/ShortStackEngineer/loop-generator/commit/553b871c72257cd317b887fca8d95740c7d29e6f))
* **observers:** wire live OTLP/HTTP export for the otlp observer ([1639094](https://github.com/ShortStackEngineer/loop-generator/commit/16390941ec134f3f5d0823dafa1baf6c397f66b5))
* **prepare:** compile reviewed claims into guarded retry contracts ([#68](https://github.com/ShortStackEngineer/loop-generator/issues/68)) ([5c2bfcb](https://github.com/ShortStackEngineer/loop-generator/commit/5c2bfcb6e5f211796570c4c0c47b4e7675b94993))
* **prepare:** coordinate authoring and challenge rounds ([#70](https://github.com/ShortStackEngineer/loop-generator/issues/70)) ([e5d8ab6](https://github.com/ShortStackEngineer/loop-generator/commit/e5d8ab64f772cfc9449139dfc679b31b4e8fca87))
* **prepare:** verify controls and reproduce the original failure twice ([#69](https://github.com/ShortStackEngineer/loop-generator/issues/69)) ([09b77a1](https://github.com/ShortStackEngineer/loop-generator/commit/09b77a123d53ef3f109b49d743b9e64b48ea33f9))
* simplify onboarding, label scripted runs, and prioritize a real-agent benchmark ([#80](https://github.com/ShortStackEngineer/loop-generator/issues/80)) ([7428faa](https://github.com/ShortStackEngineer/loop-generator/commit/7428faa26217786b9903fd9a3980eee95a3612e6))
* **skills:** ship author-loop, debug-loop, add-driver ([d6f31ee](https://github.com/ShortStackEngineer/loop-generator/commit/d6f31ee6ea199908f19546ae5194f8eedd63dc17))
* **spec:** turn the trust guards on by default ([#50](https://github.com/ShortStackEngineer/loop-generator/issues/50)) ([3b944d6](https://github.com/ShortStackEngineer/loop-generator/commit/3b944d60556fe46194e21c56e0519a96ae5de0c7))
* trustworthy loop results — change detection, honest outcomes, spec-integrity guard ([79f0ccc](https://github.com/ShortStackEngineer/loop-generator/commit/79f0ccc010aeedd2ad9724d5c3e310e63962e638))
* wire built-in drivers to consume structured feedback evaluations ([#46](https://github.com/ShortStackEngineer/loop-generator/issues/46)) ([feee6f4](https://github.com/ShortStackEngineer/loop-generator/commit/feee6f4729c4ee24be856674b7778a431ccfe0a4))
* **workshop:** practice preparation and test Pages downloads in Chrome ([#74](https://github.com/ShortStackEngineer/loop-generator/issues/74)) ([f54171d](https://github.com/ShortStackEngineer/loop-generator/commit/f54171d3a4b9a88caced70c813c45b05c6264f3e))
* write a challenge packet on every run ([#53](https://github.com/ShortStackEngineer/loop-generator/issues/53)) ([4de3172](https://github.com/ShortStackEngineer/loop-generator/commit/4de31722daba149cfa6b49c508f89880050f669f))


### Bug Fixes

* address review — RED template polarity, --no-git, trust nuance ([f2e0202](https://github.com/ShortStackEngineer/loop-generator/commit/f2e02024b2c06495f185e3f452634a84d96a52b3))
* **batch:** address review — resolve-error cascade, no spec mutation, polish ([e5dbdda](https://github.com/ShortStackEngineer/loop-generator/commit/e5dbdda36703d3eb5dc6c3a088e42a70c11bf71e))
* catch post-gate exceptions and keep spec-tamper precedence ([#55](https://github.com/ShortStackEngineer/loop-generator/issues/55)) ([5b514e1](https://github.com/ShortStackEngineer/loop-generator/commit/5b514e119c2f188163ff10ba6aba2e5a7a6f2d33))
* **cli:** report the package version and verify it before release ([#81](https://github.com/ShortStackEngineer/loop-generator/issues/81)) ([5cf1e48](https://github.com/ShortStackEngineer/loop-generator/commit/5cf1e489f42d9f1055e8d5be01d3cda97b434110))
* content-hash change detection, --driver override, init-target ([f825140](https://github.com/ShortStackEngineer/loop-generator/commit/f8251401bf31ed0fe169218e3cdcd18c6031cd42))
* content-hash change detection, --driver override, init-target ([14e187b](https://github.com/ShortStackEngineer/loop-generator/commit/14e187b86a06c30dbdda8212fa47a87520ce78a3))
* **grok:** note cached-login fallback in the no-key preflight warning ([00e7748](https://github.com/ShortStackEngineer/loop-generator/commit/00e7748ad86161fd2a3213a6a35926db984bdb62))
* unblock Stryker mutation runs on skill symlinks and fixtures ([#76](https://github.com/ShortStackEngineer/loop-generator/issues/76)) ([943a891](https://github.com/ShortStackEngineer/loop-generator/commit/943a8911023ede7b57b745b967edf658f96c1fd5))

## [0.2.0](https://github.com/ShortStackEngineer/loop-generator/compare/v0.1.3...v0.2.0) (2026-12-21)


### ⚠ BREAKING CHANGES

* **spec:** specs that relied on the implicit defaults change behaviour. A run whose checks pass before any agent work now fails with `baseline-vacuous` instead of succeeding with a warning; set `limits.baseline: false` (or pass --skip-baseline) for side-effecting checks. A mid-run edit of the spec or of a check's test files now fails the run instead of warning; set `specGuard: warn` / `evaluatorGuard: warn` to restore the old behaviour.

### Features

* add loops/ dog-food library for bug, greenfield, and refactor work ([#45](https://github.com/ShortStackEngineer/loop-generator/issues/45)) ([8ff5eef](https://github.com/ShortStackEngineer/loop-generator/commit/8ff5eeffb5f266f817603c79dc5e0f78b1fdec29))
* add post-green adversarial falsification and loopgen promote ([#60](https://github.com/ShortStackEngineer/loop-generator/issues/60)) ([135bf1f](https://github.com/ShortStackEngineer/loop-generator/commit/135bf1fbab1a2db6f87807330680f905a7139abf))
* cite a prior run's lesson when a spec repeats it ([#56](https://github.com/ShortStackEngineer/loop-generator/issues/56)) ([a066845](https://github.com/ShortStackEngineer/loop-generator/commit/a0668458e5474f3442e7bedef26816fd2c759647))
* **cli:** ship loopgen prepare and an offline retry walkthrough ([#71](https://github.com/ShortStackEngineer/loop-generator/issues/71)) ([b25a735](https://github.com/ShortStackEngineer/loop-generator/commit/b25a735c60a5fe5fa4d6165ebe693d6f3da9b364))
* **drivers:** add Antigravity and support Cursor across the Grok CLI transition ([#66](https://github.com/ShortStackEngineer/loop-generator/issues/66)) ([3358fdf](https://github.com/ShortStackEngineer/loop-generator/commit/3358fdf2fdbe270ba5aa7b00b264623a19fc5d24))
* **drivers:** support ACP v1 agents over stdio and spec-based conformance ([#65](https://github.com/ShortStackEngineer/loop-generator/issues/65)) ([67cb47f](https://github.com/ShortStackEngineer/loop-generator/commit/67cb47f71c6518842e69e33a3326a705b8a53024))
* gate loopgen run on an opt-in check-validation manifest ([#52](https://github.com/ShortStackEngineer/loop-generator/issues/52)) ([63c503f](https://github.com/ShortStackEngineer/loop-generator/commit/63c503f524c8e15221d7c417e9c8e04219e787c4))
* make local inference a first-class OpenCode path ([#48](https://github.com/ShortStackEngineer/loop-generator/issues/48)) ([45e6d0e](https://github.com/ShortStackEngineer/loop-generator/commit/45e6d0e9a35da06b6354dbafe08d8cd4df2ef678))
* map each changed path to the run that wrote it ([#54](https://github.com/ShortStackEngineer/loop-generator/issues/54)) ([d380007](https://github.com/ShortStackEngineer/loop-generator/commit/d380007b2aebf1f62d926c90e6a94d9b3f6ab3cd))
* **prepare:** compile reviewed claims into guarded retry contracts ([#68](https://github.com/ShortStackEngineer/loop-generator/issues/68)) ([5c2bfcb](https://github.com/ShortStackEngineer/loop-generator/commit/5c2bfcb6e5f211796570c4c0c47b4e7675b94993))
* **prepare:** coordinate authoring and challenge rounds ([#70](https://github.com/ShortStackEngineer/loop-generator/issues/70)) ([e5d8ab6](https://github.com/ShortStackEngineer/loop-generator/commit/e5d8ab64f772cfc9449139dfc679b31b4e8fca87))
* **prepare:** verify controls and reproduce the original failure twice ([#69](https://github.com/ShortStackEngineer/loop-generator/issues/69)) ([09b77a1](https://github.com/ShortStackEngineer/loop-generator/commit/09b77a123d53ef3f109b49d743b9e64b48ea33f9))
* simplify onboarding, label scripted runs, and prioritize a real-agent benchmark ([#80](https://github.com/ShortStackEngineer/loop-generator/issues/80)) ([7428faa](https://github.com/ShortStackEngineer/loop-generator/commit/7428faa26217786b9903fd9a3980eee95a3612e6))
* **spec:** turn the trust guards on by default ([#50](https://github.com/ShortStackEngineer/loop-generator/issues/50)) ([3b944d6](https://github.com/ShortStackEngineer/loop-generator/commit/3b944d60556fe46194e21c56e0519a96ae5de0c7))
* wire built-in drivers to consume structured feedback evaluations ([#46](https://github.com/ShortStackEngineer/loop-generator/issues/46)) ([feee6f4](https://github.com/ShortStackEngineer/loop-generator/commit/feee6f4729c4ee24be856674b7778a431ccfe0a4))
* **workshop:** practice preparation and test Pages downloads in Chrome ([#74](https://github.com/ShortStackEngineer/loop-generator/issues/74)) ([f54171d](https://github.com/ShortStackEngineer/loop-generator/commit/f54171d3a4b9a88caced70c813c45b05c6264f3e))
* write a challenge packet on every run ([#53](https://github.com/ShortStackEngineer/loop-generator/issues/53)) ([4de3172](https://github.com/ShortStackEngineer/loop-generator/commit/4de31722daba149cfa6b49c508f89880050f669f))


### Bug Fixes

* catch post-gate exceptions and keep spec-tamper precedence ([#55](https://github.com/ShortStackEngineer/loop-generator/issues/55)) ([5b514e1](https://github.com/ShortStackEngineer/loop-generator/commit/5b514e119c2f188163ff10ba6aba2e5a7a6f2d33))
* **cli:** report the package version and verify it before release ([#81](https://github.com/ShortStackEngineer/loop-generator/issues/81)) ([5cf1e48](https://github.com/ShortStackEngineer/loop-generator/commit/5cf1e489f42d9f1055e8d5be01d3cda97b434110))
* unblock Stryker mutation runs on skill symlinks and fixtures ([#76](https://github.com/ShortStackEngineer/loop-generator/issues/76)) ([943a891](https://github.com/ShortStackEngineer/loop-generator/commit/943a8911023ede7b57b745b967edf658f96c1fd5))

## [0.1.3](https://github.com/ShortStackEngineer/loop-generator/compare/v0.1.2...v0.1.3) (2026-07-16)


### Features

* add `loopgen batch` for running a punch list of loop specs ([ff8a6a8](https://github.com/ShortStackEngineer/loop-generator/commit/ff8a6a83118908c14c9cfc24785d6e0a4b8194e3))
* add `loopgen batch` for running a punch list of loop specs ([4a40afb](https://github.com/ShortStackEngineer/loop-generator/commit/4a40afbd22539eb937e201baedbaacabb51df0c9))
* add grok driver for xAI Grok Build CLI (headless -p) ([63912e6](https://github.com/ShortStackEngineer/loop-generator/commit/63912e6eb80b821652255b267ec7181e4c25d3d8))
* **cli:** add `generate --verify` and safer generated defaults ([b2a3813](https://github.com/ShortStackEngineer/loop-generator/commit/b2a3813835266ccd1cc4c8f7b7b4a0eb53d07d4c))
* **drivers:** add AgentEvent emit seam and shared CLI plumbing ([f0527e7](https://github.com/ShortStackEngineer/loop-generator/commit/f0527e79b8cc22aa8146dd0f9c82c6f39d96135b))
* **drivers:** add github-copilot agent driver ([5d0a042](https://github.com/ShortStackEngineer/loop-generator/commit/5d0a04248c256eba68cd62be6a7b9068c37305d4))
* **drivers:** add opencode agent driver ([f0dc58b](https://github.com/ShortStackEngineer/loop-generator/commit/f0dc58b2e06356c5ef70709ea9dbf11fe4a8a311))
* **engine:** diff feedback, off-git trust warnings, and cost/token budgets ([89c6e63](https://github.com/ShortStackEngineer/loop-generator/commit/89c6e633ffdeed49ecd19520099805538f108e50))
* **engine:** enforceable baseline + spec-tamper policy (trust guards) ([224a141](https://github.com/ShortStackEngineer/loop-generator/commit/224a141b22df4bd97896a08f63579137fd06772f))
* **engine:** evaluator-integrity guard ([0f7134f](https://github.com/ShortStackEngineer/loop-generator/commit/0f7134f3ea8fa68de01734c7b00fdd861aa038e6))
* **engine:** run evaluators sequentially by default (evaluation.concurrency) ([b7ce670](https://github.com/ShortStackEngineer/loop-generator/commit/b7ce670b048c3ae3341b4bb3e6410b85f8c07117))
* git run checkpoints and plug-in-resolution lint rules ([#37](https://github.com/ShortStackEngineer/loop-generator/issues/37)) ([f6d1a2a](https://github.com/ShortStackEngineer/loop-generator/commit/f6d1a2aaf3da9546641a3bd8f399ab0a59ac6701))
* **lint:** add `loopgen lint` + run-path workspace preflight (Layer 0) ([9d12455](https://github.com/ShortStackEngineer/loop-generator/commit/9d1245552ad3bf18964ae5a37882ac985cb170c8))
* **observability:** add Stage-1 trace recorder and JSONL sink ([e7a6c6e](https://github.com/ShortStackEngineer/loop-generator/commit/e7a6c6e42691b4d40afb348c2f600bb5b44287a1))
* **observers:** add the Observer plug-in point with jsonl + OTLP built-ins ([3a5707c](https://github.com/ShortStackEngineer/loop-generator/commit/3a5707ce49eff1824bc42f2a8e7541ba797bd890))
* **observers:** nest agent turns as spans under each iteration ([553b871](https://github.com/ShortStackEngineer/loop-generator/commit/553b871c72257cd317b887fca8d95740c7d29e6f))
* **observers:** wire live OTLP/HTTP export for the otlp observer ([1639094](https://github.com/ShortStackEngineer/loop-generator/commit/16390941ec134f3f5d0823dafa1baf6c397f66b5))
* **skills:** ship author-loop, debug-loop, add-driver ([d6f31ee](https://github.com/ShortStackEngineer/loop-generator/commit/d6f31ee6ea199908f19546ae5194f8eedd63dc17))
* trustworthy loop results — change detection, honest outcomes, spec-integrity guard ([79f0ccc](https://github.com/ShortStackEngineer/loop-generator/commit/79f0ccc010aeedd2ad9724d5c3e310e63962e638))


### Bug Fixes

* address review — RED template polarity, --no-git, trust nuance ([f2e0202](https://github.com/ShortStackEngineer/loop-generator/commit/f2e02024b2c06495f185e3f452634a84d96a52b3))
* **batch:** address review — resolve-error cascade, no spec mutation, polish ([e5dbdda](https://github.com/ShortStackEngineer/loop-generator/commit/e5dbdda36703d3eb5dc6c3a088e42a70c11bf71e))
* content-hash change detection, --driver override, init-target ([f825140](https://github.com/ShortStackEngineer/loop-generator/commit/f8251401bf31ed0fe169218e3cdcd18c6031cd42))
* content-hash change detection, --driver override, init-target ([14e187b](https://github.com/ShortStackEngineer/loop-generator/commit/14e187b86a06c30dbdda8212fa47a87520ce78a3))
* **grok:** note cached-login fallback in the no-key preflight warning ([00e7748](https://github.com/ShortStackEngineer/loop-generator/commit/00e7748ad86161fd2a3213a6a35926db984bdb62))

## [0.1.2](https://github.com/ShortStackEngineer/loop-generator/compare/v0.1.1...v0.1.2) (2026-07-13)


### Features

* git run checkpoints and plug-in-resolution lint rules ([#37](https://github.com/ShortStackEngineer/loop-generator/issues/37)) ([f6d1a2a](https://github.com/ShortStackEngineer/loop-generator/commit/f6d1a2aaf3da9546641a3bd8f399ab0a59ac6701))

## [0.1.1](https://github.com/ShortStackEngineer/loop-generator/compare/v0.1.0...v0.1.1) (2026-07-10)


### Features

* add `loopgen batch` for running a punch list of loop specs ([ff8a6a8](https://github.com/ShortStackEngineer/loop-generator/commit/ff8a6a83118908c14c9cfc24785d6e0a4b8194e3))
* add `loopgen batch` for running a punch list of loop specs ([4a40afb](https://github.com/ShortStackEngineer/loop-generator/commit/4a40afbd22539eb937e201baedbaacabb51df0c9))
* add grok driver for xAI Grok Build CLI (headless -p) ([63912e6](https://github.com/ShortStackEngineer/loop-generator/commit/63912e6eb80b821652255b267ec7181e4c25d3d8))
* **cli:** add `generate --verify` and safer generated defaults ([b2a3813](https://github.com/ShortStackEngineer/loop-generator/commit/b2a3813835266ccd1cc4c8f7b7b4a0eb53d07d4c))
* **drivers:** add AgentEvent emit seam and shared CLI plumbing ([f0527e7](https://github.com/ShortStackEngineer/loop-generator/commit/f0527e79b8cc22aa8146dd0f9c82c6f39d96135b))
* **drivers:** add github-copilot agent driver ([5d0a042](https://github.com/ShortStackEngineer/loop-generator/commit/5d0a04248c256eba68cd62be6a7b9068c37305d4))
* **drivers:** add opencode agent driver ([f0dc58b](https://github.com/ShortStackEngineer/loop-generator/commit/f0dc58b2e06356c5ef70709ea9dbf11fe4a8a311))
* **engine:** diff feedback, off-git trust warnings, and cost/token budgets ([89c6e63](https://github.com/ShortStackEngineer/loop-generator/commit/89c6e633ffdeed49ecd19520099805538f108e50))
* **engine:** enforceable baseline + spec-tamper policy (trust guards) ([224a141](https://github.com/ShortStackEngineer/loop-generator/commit/224a141b22df4bd97896a08f63579137fd06772f))
* **engine:** evaluator-integrity guard ([0f7134f](https://github.com/ShortStackEngineer/loop-generator/commit/0f7134f3ea8fa68de01734c7b00fdd861aa038e6))
* **engine:** run evaluators sequentially by default (evaluation.concurrency) ([b7ce670](https://github.com/ShortStackEngineer/loop-generator/commit/b7ce670b048c3ae3341b4bb3e6410b85f8c07117))
* **lint:** add `loopgen lint` + run-path workspace preflight (Layer 0) ([9d12455](https://github.com/ShortStackEngineer/loop-generator/commit/9d1245552ad3bf18964ae5a37882ac985cb170c8))
* **observability:** add Stage-1 trace recorder and JSONL sink ([e7a6c6e](https://github.com/ShortStackEngineer/loop-generator/commit/e7a6c6e42691b4d40afb348c2f600bb5b44287a1))
* **observers:** add the Observer plug-in point with jsonl + OTLP built-ins ([3a5707c](https://github.com/ShortStackEngineer/loop-generator/commit/3a5707ce49eff1824bc42f2a8e7541ba797bd890))
* **observers:** nest agent turns as spans under each iteration ([553b871](https://github.com/ShortStackEngineer/loop-generator/commit/553b871c72257cd317b887fca8d95740c7d29e6f))
* **observers:** wire live OTLP/HTTP export for the otlp observer ([1639094](https://github.com/ShortStackEngineer/loop-generator/commit/16390941ec134f3f5d0823dafa1baf6c397f66b5))
* **skills:** ship author-loop, debug-loop, add-driver ([d6f31ee](https://github.com/ShortStackEngineer/loop-generator/commit/d6f31ee6ea199908f19546ae5194f8eedd63dc17))
* trustworthy loop results — change detection, honest outcomes, spec-integrity guard ([79f0ccc](https://github.com/ShortStackEngineer/loop-generator/commit/79f0ccc010aeedd2ad9724d5c3e310e63962e638))


### Bug Fixes

* address review — RED template polarity, --no-git, trust nuance ([f2e0202](https://github.com/ShortStackEngineer/loop-generator/commit/f2e02024b2c06495f185e3f452634a84d96a52b3))
* **batch:** address review — resolve-error cascade, no spec mutation, polish ([e5dbdda](https://github.com/ShortStackEngineer/loop-generator/commit/e5dbdda36703d3eb5dc6c3a088e42a70c11bf71e))
* content-hash change detection, --driver override, init-target ([f825140](https://github.com/ShortStackEngineer/loop-generator/commit/f8251401bf31ed0fe169218e3cdcd18c6031cd42))
* content-hash change detection, --driver override, init-target ([14e187b](https://github.com/ShortStackEngineer/loop-generator/commit/14e187b86a06c30dbdda8212fa47a87520ce78a3))
* **grok:** note cached-login fallback in the no-key preflight warning ([00e7748](https://github.com/ShortStackEngineer/loop-generator/commit/00e7748ad86161fd2a3213a6a35926db984bdb62))
