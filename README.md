# 🌍 Planet Ecosystem Sim

A real-time 3D voxel planet with a gene-driven evolving ecosystem. Animals are
born with a genome of ~40 traits — physical, sensory, metabolic, behavioral,
dietary, social, cognitive — that fully determine their phenotype, decisions
and learned spatial memory. Over generations, mutation + selection produce
emergent speciation, territorial dynamics, predator-prey cycles and
evolutionary radiation.

Built with pure HTML/CSS/JavaScript and Three.js (no build tools).

## Run it

You need any static HTTP server (the importmap requires modules to be served,
not opened via `file://`):

```bash
npx serve .
# then open http://localhost:3000
```

Alternatives: VS Code Live Server, `python -m http.server`, etc.

## What's inside

- **Cube-sphere planet** (6 × 64² cells) with multi-scale noise terrain,
  biomes, day/night cycle, seasons, polar climate gradient, freezing.
- **Gene-driven animals**: every trait — from `maxHp` and `speed` to
  `riskTolerance`, `sociality`, `adaptivity` — is in the genome. The
  `Phenotype` class expresses these once per animal.
- **FSM AI** with states for wandering / hunting / fleeing / mating / sleeping
  / drinking / eating / seeking better climate / etc., all driven by gene
  thresholds.
- **Reproductive isolation + automatic speciation**: a `SpeciesRegistry`
  clusters drifting sub-populations and spawns new lineages with auto-named
  greek-letter suffixes (`Wolf-α`).
- **Spatial memory** per individual: each animal builds a mental map of ~384
  zones, scoring them for safety/food/water/prey/rivals, with `familiarity`
  and an `adaptivity`-driven learning rate. Decisions are biased (not
  replaced) by memory.
- **Live inspector UI**: click any animal for a 3-tab panel — state & info,
  full genome, full brain (drives, current decision, personality dials, last
  events, FSM trace, memory zones).
- **Analytics panel**: population timelines, vitals, gene drift, mortality,
  food-web matrix, generation depth.

## Project structure

```
src/
├── main.js                          entry point + render loop
├── constants.js                     planet size, biomes, climate constants
├── planet/                          terrain generation + rendering
├── ecosystem/
│   ├── World.js                     central manager, spatial queries
│   ├── Animal.js                    base class + FSM definitions
│   ├── Phenotype.js                 expressed traits from genome
│   ├── Genome.js / GeneDefs.js      single source of truth for genes
│   ├── AnimalMemory.js              spatial learning
│   ├── SpeciesRegistry.js           speciation + lineage tracking
│   ├── Carcass.js, PlantSystem.js, StateMachine.js
│   └── species/                     per-species config + factories
├── render/                          Three.js instanced renderers
├── ui/                              StatsPanel, DetailPanel, LogPanel, AnalyticsPanel
└── logging/                         simulation logger + JSON export
```

## Inspecting & exporting

- Click any animal to open the **detail panel** (state / genome / brain tabs).
- Top-right shows live species counts + trends + Shannon diversity index.
- Bottom-right **📊 analytics** opens charts and the food-web matrix.
- Bottom-left **☰ log** has the chronological event feed and a `stats` tab
  with a text snapshot — copy or export as JSON.

## Tuning ideas

- Mutation rate: `Genome.breed(...)` in `src/ecosystem/Genome.js`.
- Speciation strictness: thresholds in `src/ecosystem/SpeciesRegistry.js`.
- Memory bias intensity: weights inside `findNearest*` in
  `src/ecosystem/World.js`; set `USE_MEMORY_BIAS = false` there to disable
  decision biasing while still observing memory in the UI.
- Per-species `geneInit` ranges in `src/ecosystem/species/*.js`.

## License

MIT
