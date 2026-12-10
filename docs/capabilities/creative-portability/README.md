# Optional creative portability intake

Status: candidate scaffold extension, documentation/template only. It is not a new default runtime, admitted capability, or change to the conversation compiler.

Use this intake only when a project needs to preserve creative source, move assets across tools, recompose worlds, carry authored behavior or resume creative work independently. A basic directory, workflow or ordinary CRUD application does not need a 3D pipeline merely because it is a Quirk project.

## Dependencies and source of truth

Organization interoperability candidate [Quirk-Systems/.github#73](https://github.com/Quirk-Systems/.github/pull/73); Core invariants [quirk-core#15](https://github.com/Quirk-Systems/quirk-core/pull/15); operational package schema and local inspector [quirk-os#160](https://github.com/Quirk-Systems/quirk-os/pull/160); reference fixture and skill source [Quirk#43](https://github.com/Quirk-Systems/Quirk/pull/43). These are review candidates. Do not vendor an unreviewed schema as canonical or treat a template as permission.

## Process

1. Copy project-intake.example.json to a project-owned planning location only when applicability is confirmed. Populate the exact owner, source, destinations, purpose, protected choices, rights and authority separately. Blank and unknown values are blockers, not defaults.
2. Choose standards according to project need: native editable source always; OpenUSD composition for complex 3D, glTF/GLB runtime publication; MaterialX/OpenPBR, OpenTimelineIO, OpenColorIO/OpenEXR/OpenVDB, OpenXR/WebXR and C2PA only when justified. Pin versions and supported extensions.
3. Put source and derivative inventories under the actual creative owner's structure. Use a package manifest conforming to the separately reviewed Quirk OS version, not this intake. Keep source, composition, runtime, behavior, expression, provenance and receipts as separately addressable files. Keep large binary storage, licensing, cost and retention in an explicit project decision; never publish source by default.
4. Implement one opt-in adapter behind an explicit bounded action; no automatic imported-graph execution or arbitrary URL/file access. Establish isolation/resource budgets, dependency closure, error and unsupported-extension fallback, accessibility, rollback, and source immutability.
5. Run integrity, target-format conformance, independent runtime comparison, protected-choice checks, deliberate-loss case, and independent resumption. Record actual command, revision, tool version, target version, digests, loss and unresolved checks.
6. Present review and effect authorization separately. Block on unresolved protected choices, rights or evidence; the inspector's REVIEW_REQUIRED is not PASS or consent. Keep exact-action Human Gate and original source.
7. Add CI checks only when reproducible and independently reviewed; do not add default dependencies or change scaffold-wide workflows from this candidate.

## Completion checklist

- [ ] Actual project owner, use case and destination confirmed.
- [ ] Native sources and trusted protected-choice baseline preserved.
- [ ] Versioned adapter/format/dependency inventory, rights, limitations and retention reviewed.
- [ ] Local integrity and actual format validation with exact evidence.
- [ ] Independent target and behavioral fidelity checks; deliberate loss reported.
- [ ] Independent resumption and accessibility/recovery tested.
- [ ] Explicit human decision on nonprotected losses and exact proposed side effect.
- [ ] Release/rollback plan if separately authorized.

No code generation, CI activation, schema registration, package admission, publication or deployment occurs by copying this file.
