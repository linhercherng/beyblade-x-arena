# Combat Presentation Implementation Plan

**Goal:** Make battle motion read like a competitive broadcast: larger readable action, layered contact effects and visible pursuit paths, without changing simulation or saved results.

**Architecture:** Extend the existing Three.js renderer, simulation-time effect clock, fixed particle buffers and camera. Add one fixed-capacity contact-wave mesh and two reusable motion ribbons. Keep physics, roster, combat profiles, launch input, audio timing and storage unchanged. Replays use the same presentation with pause/seek/reset cleanup.

**Design:** Favor readable force and trajectories over screen-filling flashes or constant camera shake. Ordinary brushes remain restrained; solid impacts and dash hits spread over a larger local area. Portrait shots use the vertical space for separated opponents, while the HUD stays legible and whole-arena/replay camera controls retain their roles.

**Stack:** Existing TypeScript/Three.js, Node tests and Playwright. No new dependency or generated image asset.

## Tasks and checks

- [ ] Record before screenshots and native rendering profile.
- [ ] RED then GREEN: bounded, deterministic contact-wave timing and geometry; portrait/landscape camera projection includes both models with safe margins.
- [ ] Add pooled contact arcs/cuts, stronger but bounded ballistic sparks, and gradient pursuit ribbons. No per-frame geometry/material construction.
- [ ] Integrate safe portrait framing, stage sizing and restrained contrast. Keep inspection, full view, opening, exits and highlight framing safe.
- [ ] Browser checks: desktop/mobile frames, weak/heavy/dash differentiation, pause/seek/clear, reduced motion, maximum event load, stable GPU resources and actual frame timing. Compare before/after pixels.
- [ ] Core/build and frozen v1–v7 replay checks. Confirm physics/catalog/tuning snapshots byte-identical; preserve balance gates.
- [ ] Independent review, exact-source release/CI, GitHub synchronization and public Site verification. Keep audience public. No claim of physical iPhone verification.

## Scope

Runtime files: `src/arena.ts`, new `src/combat-vfx.ts`, new `src/combat-camera.ts`, scoped `src/style.css`. Tests: focused core, presentation fixture and browser cases, existing impact/dash/camera/replay/resource checks. Version/docs/release evidence follow the existing release workflow.

The inherited CSS UI easing tokens remain in place. Three.js effects need dynamic geometry and camera transforms; they run in the existing RAF loop with fixed buffers, rather than adding a second animation loop or a postprocessing stack.
