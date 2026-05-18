# 🌍 Planet Ecosystem Sim

A real-time 3D ecosystem on a voxel planet, where every animal is born with a
~40-gene genome that fully determines its body, behaviour, decisions and
spatial memory. Selection and mutation do the rest: predator-prey cycles,
territorial dynamics, herd formation and **automatic speciation** emerge from
the simulation, not from scripted rules.

> Built with pure HTML/CSS/JavaScript and Three.js. No build tools, no
> bundler, no dependencies beyond a CDN importmap. Open `index.html` through
> any static server and it runs.

---

## Why this exists

Most ecosystem demos hard-code species behaviours: "wolves chase rabbits",
"rabbits eat grass". This project starts from a different premise:

- **There are no species.** There are *genomes*, which express into
  phenotypes. The classification "Wolf" is just a starting cluster — over
  generations the simulation can split it, merge it, or grow new lineages.
- **There are no scripted predators or prey.** `canHuntPrey(a, b)` is a pure
  function of genes (meat affinity, attack power, defense, locomotion,
  flight asymmetry). If a "Rabbit" lineage drifts towards `meatAffinity = 0.8`
  and `attackPower = 1.4`, it *will* start hunting smaller things.
- **There are no scripted preferences.** Every animal builds its own mental
  map of safe waterholes, food-rich zones and dangerous neighbourhoods, and
  weights its choices accordingly.

The goal is to provide a small, transparent sandbox where the same building
blocks (genes → phenotype → FSM → memory → selection) generate visibly
different outcomes for each run.

---

## Quick start

You need a static HTTP server because ES modules + importmap don't work over
`file://`.

```bash
# Easiest
npx serve .
# → open http://localhost:3000

# Alternatives
python -m http.server          # → http://localhost:8000
# Or "Open with Live Server" in VS Code
```

No `npm install` is needed — Three.js and simplex-noise are pulled from a CDN
via the importmap in `index.html`.

---

## What you can do in the UI

- 🖱️ **Rotate / zoom** with the mouse to navigate the planet.
- 👆 **Click on any animal** to open the inspector. It has three tabs:
  - **State & info** — vitals, age, lineage, climate comfort, diet.
  - **Genome** — all ~40 genes grouped by category, colour-coded for
    above/below the species centroid.
  - **Brain** — drives, current decision, target, threat, social pull,
    personality dials, last drink/eat/kill/flee, active timers, last 8 FSM
    transitions, and per-zone memory.
- 📊 **Analytics panel** (bottom-right): population timelines, vitals, gene
  drift over time, mortality causes, food-web matrix, generation depth.
- ☰ **Log panel** (bottom-left): chronological event feed (births, deaths,
  hunts, speciation, extinctions) and a textual stats snapshot you can copy
  or export as JSON.
- ⏸ **Pause / play / fast-forward** controls in the top-right.
- 🌡️ **Hover** any point on the planet to see biome + local temperature.

---

## How it works

### The planet

A **6-face cube-sphere** subdivided into 64×64 cells per face → 24,576 cells
total. Each cell has a biome (deep/shallow ocean, beach, plains, forest,
hills, mountains, peaks), a precomputed polar factor, and a memory-zone id
(384 zones, each grouping 64 cells). Terrain comes from multi-scale fractal
simplex noise with tanh sharpening; plants grow logistically per cell and
spread to neighbours; ice forms when local temperature drops below freezing.

A tilted day/night cycle (~90s sim per day) and a seasonal sine wave drive
climate variation; polar cells stay reliably cold, equatorial ones warm.

### The animals — gene → phenotype → behaviour

The genome is a single object of ~40 numeric genes, all defined in one place
([`src/ecosystem/GeneDefs.js`](src/ecosystem/GeneDefs.js)):

| Category | Example genes |
|---|---|
| **Locomotion** | `walkingAbility`, `swimmingAbility`, `flyingAbility` |
| **Physical** | `speed`, `size`, `maxHp`, `maxAge`, `attackPower`, `defense` |
| **Sensory** | `perception`, `fearRadius` |
| **Metabolism** | `metabolism`, `hungerGain`, `hydrationDrain`, `energyDrain`, `eatRate`, `drinkRate`, `digestiveEfficiency`, `waterEfficiency`, `fastingTolerance` |
| **Diet** | `meatAffinity`, `plantAffinity`, `carcassAppeal`, `grassAffinity`, `treeAffinity`, `algaeAffinity` |
| **Behavior** | `aggression`, `caution`, `courageThreshold`, `riskTolerance`, `needPriority`, `desperationThreshold`, `sociality`, `crowdTolerance`, `overpopResponse`, `adaptivity`, `nocturnality`, `matingDrive` |
| **Reproduction** | `reproductionAge`, `reproductionCooldown`, `fertility` |
| **Aesthetic** | `colorR`, `colorG`, `colorB` |

When an animal is born, a `Phenotype` instance expresses these genes once
into stable derived traits (`canHunt`, `canGraze`, `diet`, `flightAltitude`,
`maxHp`, `defenseDrag`, `preferredPlantType`, etc.) which the FSM and combat
math read every tick — no recomputation, no surprises.

### Decisions

A finite state machine drives behaviour: `WANDERING`, `HUNGRY`, `EATING`,
`THIRSTY`, `DRINKING`, `SLEEPING`, `SEEKING_MATE`, `MATING`, `HUNTING`,
`ATTACKING`, `CONSUMING_CARCASS`, `FLEEING`, `SEEKING_CLIMATE`.

Every transition condition is parameterised by genes — `courageThreshold`
decides when to retreat in combat, `riskTolerance` decides whether to ignore
a nearby predator when starving, `needPriority` decides whether food beats
thirst, `overpopResponse` decides whether to flee or *attack a conspecific*
when overcrowded.

### Spatial learning

Each animal owns an `AnimalMemory` keyed by zone (out of 384). For every
zone it has visited it stores `safetyScore`, `foodScore`, `waterScore`,
`preyScore`, `rivalScore` and a `familiarity` that grows monotonically with
direct experience. Scores move as exponential moving averages toward event
targets (drinking peacefully nudges `waterScore→1` and `safetyScore→+0.7`;
seeing a predator within 25 units nudges `safetyScore→−1` proportional to
proximity). The `adaptivity` gene compresses how fast scores update and
decay — *familiarity is independent of adaptivity*, so even cautious
"traditionalist" animals can know their territory well.

Memory does **not** replace the FSM. It **biases** `findNearestWater`,
`findNearestFood`, `findNearestPrey` with `-distance + score * weight`,
combined with an ε-greedy exploration term (higher in crisis, lower when
cautious). Emergencies (flee, combat) bypass memory entirely — reflexes stay
fast.

### Reproductive isolation & speciation

Mating requires gene-space distance below `BREEDING_THRESHOLD = 0.35`;
fertility falls smoothly to zero approaching that threshold. A
`SpeciesRegistry` tracks every active lineage and, every 25 sim seconds,
runs a clustering pass: members of a species drifting beyond
`SPLIT_THRESHOLD` from the centroid that also cluster together within
`CLUSTER_RADIUS` and reach `MIN_FOUNDERS = 8` are reassigned to a brand-new
species (`Wolf-α`, `Wolf-β`, ...). A symmetric merge pass folds redundant
sibling species back together. New species get auto-generated names, colours
(HSV-shifted from the parent) and propagate to the stats panel and the
phylogeny tree in real time. The food-web matrix and the Shannon diversity
index update automatically.

---

## Project layout

```
src/
├── main.js                          entry point + render loop
├── constants.js                     planet size, biomes, climate constants
│
├── planet/
│   ├── TerrainNoise.js              multi-scale fractal simplex
│   ├── BiomeMapper.js               height + moisture → biome
│   ├── PlanetGeometry.js            cube-sphere generation, cross-face neighbours
│   └── PlanetRenderer.js            one InstancedMesh per biome
│
├── ecosystem/
│   ├── World.js                     central manager, spatial queries, registry hooks
│   ├── Animal.js                    base class + FSM definitions
│   ├── Phenotype.js                 expressed traits from a genome
│   ├── Genome.js / GeneDefs.js      single source of truth for all genes
│   ├── AnimalMemory.js              per-animal spatial learning
│   ├── SpeciesRegistry.js           lineage tracking, speciation/merge passes
│   ├── PlantSystem.js               logistic growth + spread between cells
│   ├── Carcass.js                   decaying food source
│   ├── StateMachine.js              generic FSM with transition trace
│   └── species/                     8 base configs + factories
│
├── render/                          Three.js instanced renderers + HP bars
│
├── ui/
│   ├── StatsPanel.js                live species list + diversity index
│   ├── DetailPanel.js               3-tab animal inspector
│   ├── LogPanel.js                  event feed + stats text snapshot
│   ├── AnalyticsPanel.js            population / vitals / genes / mortality / food-web / phylogeny
│   ├── SimControls.js               pause / play / fast-forward
│   ├── CameraController.js          orbit + follow
│   └── charts.js                    canvas line / matrix / stacked-bar helpers
│
└── logging/
    └── SimulationLogger.js          event hooks + JSON export
```

---

## Tuning guide

Most balance and behaviour knobs live in three places:

- **Genome mutation rate / strength** — in [`src/ecosystem/Genome.js`](src/ecosystem/Genome.js) (`Genome.breed`).
  Raise for faster evolution and visible speciation in short runs (at the
  cost of noisier populations).
- **Speciation thresholds** — `BREEDING_THRESHOLD`, `SPLIT_THRESHOLD`,
  `CLUSTER_RADIUS`, `MIN_FOUNDERS`, `SPECIATION_INTERVAL_S` in
  [`src/ecosystem/SpeciesRegistry.js`](src/ecosystem/SpeciesRegistry.js).
- **Per-species defaults** — every species file in
  [`src/ecosystem/species/`](src/ecosystem/species/) only defines `name`,
  `icon`, `color`, `initialCount`, `preferredBiomes` and a `geneInit` block
  with the random ranges for that species' starting genome. Adjust those
  ranges to bias starting populations toward different niches.

To turn off memory-biased decision making while still observing memory in
the UI (e.g. for debugging or to compare runs), set `USE_MEMORY_BIAS = false`
at the top of [`src/ecosystem/World.js`](src/ecosystem/World.js).

---

## Performance notes

Designed to sustain ~2× real-time with ~2,000 active animals on a laptop:

- Animal ticks are **staggered 1/3** per global tick (with `dt × 3`); the
  visual interpolation keeps motion smooth.
- Predator detection uses a **per-animal cached arc scan** valid for 4
  ticks, so the dozen flee-condition checks per tick collapse into a single
  cell-neighbour walk.
- Plant growth is throttled to ~1 Hz and skips cells already at carrying
  capacity.
- `cell.zoneId` and `cell.polarFactor` are precomputed at planet generation.
- Memory decay is batched every 10 sim-seconds per animal.

---

## Roadmap (not in v1)

- Seasonal invalidation of memory (zone value drifts with season).
- Phylogenetic inheritance of partial memory (parents pass down "safe spots").
- Active geographic barriers to encourage allopatric speciation.
- Migration patterns driven by long-term climate gradient memory.
- An in-browser timeline scrubber for replaying populations from snapshots.

---

## License

Released under the MIT License — see [LICENSE](LICENSE).
