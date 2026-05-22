import * as THREE from 'three';

import { createNoiseFunctions } from '../planet/TerrainNoise.js';
import { generatePlanet, worldPosToCell } from '../planet/PlanetGeometry.js';
import { PlanetRenderer, setReliefScale } from '../planet/PlanetRenderer.js';
import { PlantRenderer }    from '../render/PlantRenderer.js';
import { CarcassRenderer }  from '../render/CarcassRenderer.js';
import { HpBarRenderer }    from '../render/HpBarRenderer.js';
import { FrozenRenderer }   from '../render/FrozenRenderer.js';
import { CloudRenderer }    from '../render/CloudRenderer.js';
import { CloudShadowRenderer } from '../render/CloudShadowRenderer.js';
import { AnimalRenderer }   from '../render/AnimalRenderer.js';
import { World }            from '../ecosystem/World.js';
import { makeFactoryForConfig } from '../ecosystem/DynamicAnimal.js';
import { StatsPanel }       from '../ui/StatsPanel.js';
import { SimControls, isHeadlessSpeed, headlessTarget } from '../ui/SimControls.js';
import { DetailPanel }      from '../ui/DetailPanel.js';
import { CameraController } from '../ui/CameraController.js';
import { LogPanel }         from '../ui/LogPanel.js';
import { SpawnPanel }       from '../ui/SpawnPanel.js';
import { AnalyticsPanel }   from '../ui/AnalyticsPanel.js';
import { SimulationLogger } from '../logging/SimulationLogger.js';

import { PLANET_RADIUS, SIM_TICK_MS, BIOME_NAMES, GRID_SIZE, setPlanetRadius } from '../constants.js';

// Baseline radius (the const value before any per-world scaling). Each sim
// resets to BASE_RADIUS × world.radiusMul at start.
const BASE_RADIUS = 625;

const ANIMAL_SIZE_REF = 2.4;   // must match AnimalRenderer's constant

/**
 * SimRunner — owns one running simulation: planet, world, renderers, panels,
 * the render+tick loop, and all the input handlers (hover, click).
 *
 * Built from a SimulationConfig: { worldConfig, creatures: [{config, count}] }.
 * Call start() to begin RAF loop; stop() halts it; dispose() removes panels
 * + 3D objects so a new sim can take its place.
 */
export class SimRunner {
  constructor({ scene, camera, canvas, controls, renderer, sun, moon, simulationConfig }) {
    this.scene  = scene;
    this.camera = camera;
    this.canvas = canvas;
    this.controls = controls;
    this.renderer = renderer;
    this.sun  = sun;
    this.moon = moon;
    this.config = simulationConfig;

    this._sceneObjects = [];   // added meshes to remove on dispose
    this._listeners    = [];   // {target, event, handler} to remove on dispose
    this._intervals    = [];
    this._rafHandle    = null;
    this._running      = false;
    this._simSpeed     = 1;
  }

  start() {
    const cfg = this.config;
    // --- Apply world size + terrain relief BEFORE any cell/renderer is built ---
    // PLANET_RADIUS is snapshotted by anything computing positions at build
    // time, and RELIEF_SCALE is read by visualHeightOf() the first time each
    // cell's visual height is computed (cached thereafter). Both MUST be set
    // before generatePlanet / new PlanetRenderer / new World.
    const radiusMul   = cfg.worldConfig?.params?.radiusMul   ?? 1.0;
    const reliefScale = cfg.worldConfig?.params?.reliefScale ?? 1.0;
    setPlanetRadius(BASE_RADIUS * radiusMul);
    setReliefScale(reliefScale);

    // --- Planet ---
    const seed = cfg.worldConfig?.seed ?? 1337;
    const { heightNoise, moistureNoise, plantNoise, seaPlantNoise } = createNoiseFunctions(seed);
    const cells = generatePlanet(heightNoise, moistureNoise, plantNoise, seaPlantNoise);
    const planetRenderer = new PlanetRenderer(this.scene, cells);
    this._sceneObjects.push(planetRenderer.mesh);

    // Reposition camera + orbit controls for the new world size — keep the
    // same RELATIVE distance so the user always sees roughly the whole planet.
    this.camera.position.set(0, 0, PLANET_RADIUS * 2.6);
    if (this.controls) {
      this.controls.minDistance = PLANET_RADIUS * 1.12;
      this.controls.maxDistance = PLANET_RADIUS * 6.0;
      this.controls.update();
    }

    // --- World ---
    const world = new World(cells, cfg.evolutionConfig ?? {});
    // Apply world parameters
    if (cfg.worldConfig?.params) {
      const p = cfg.worldConfig.params;
      if (p.dayLengthSec)   world.dayLengthSec = p.dayLengthSec;
      if (p.yearMultiplier) world.yearLengthSec = world.dayLengthSec * p.yearMultiplier;
    }

    // --- Register & spawn creatures ---
    const creatureConfigs = [];
    for (const { config, count } of cfg.creatures) {
      creatureConfigs.push(config);
      const factory = makeFactoryForConfig(config);
      world.registerSpecies(config.name, factory);
      for (let i = 0; i < count; i++) {
        const norm = world._randomPreferredNormal(config.name);
        world.addAnimal(factory(norm));
      }
    }

    // --- Renderers ---
    const plantRenderer   = new PlantRenderer(this.scene, cells);
    const frozenRenderer  = new FrozenRenderer(this.scene);
    const carcassRenderer = new CarcassRenderer(this.scene, cells);
    const animalRenderer  = new AnimalRenderer(this.scene, creatureConfigs);
    const hpBarRenderer   = new HpBarRenderer(this.scene);
    const cloudRenderer   = new CloudRenderer(this.scene);
    const cloudShadowRenderer = new CloudShadowRenderer(this.scene, cells);
    const cameraController = new CameraController(this.camera, this.controls, this.canvas);

    // --- UI panels ---
    const statsPanel  = new StatsPanel(creatureConfigs);
    const detailPanel = new DetailPanel(cameraController);
    const logger      = new SimulationLogger(world, creatureConfigs, {
      seed:            cfg.worldConfig?.seed ?? seed,
      worldConfig:     cfg.worldConfig ?? null,
      evolutionConfig: cfg.evolutionConfig ?? null,
      constants:       { gridSize: GRID_SIZE, planetRadius: PLANET_RADIUS, simTickMs: SIM_TICK_MS },
    });
    const logPanel    = new LogPanel(logger);
    const analytics   = new AnalyticsPanel(logger, creatureConfigs);
    const spawnPanel  = new SpawnPanel({ world, creatureConfigs });
    const btnSpawn = document.getElementById('btn-spawn');
    const onSpawnClick = () => spawnPanel.open();
    btnSpawn?.addEventListener('click', onSpawnClick);
    if (btnSpawn) this._listeners.push({ target: btnSpawn, event: 'click', handler: onSpawnClick });

    let simSpeed = 1;
    const simControls = new SimControls(s => { simSpeed = s; this._simSpeed = s; });
    this._simControls = simControls;

    // Selection ring
    const selRingGeo = new THREE.TorusGeometry(4.5, 0.35, 6, 20);
    const selRingMat = new THREE.MeshBasicMaterial({ color: 0xffcc66, transparent: true, opacity: 0.9 });
    const selRing    = new THREE.Mesh(selRingGeo, selRingMat);
    selRing.visible  = false;
    this.scene.add(selRing);
    this._sceneObjects.push(selRing);

    // Hover info — biome + temp on planet hover
    const hoverInfo  = document.getElementById('hover-info');
    const hoverBiome = document.getElementById('hover-biome');
    const hoverTemp  = document.getElementById('hover-temp');
    const hoverRay   = new THREE.Raycaster();
    const hoverMouse = new THREE.Vector2();
    const hoverNormal = new THREE.Vector3();
    let lastHoverEvent = null;
    let hoverThrottle  = 0;

    const onMouseMove  = (e) => { lastHoverEvent = e; };
    const onMouseLeave = () => { lastHoverEvent = null; hoverInfo?.classList.add('hidden'); };
    this.canvas.addEventListener('mousemove', onMouseMove);
    this.canvas.addEventListener('mouseleave', onMouseLeave);
    this._listeners.push({ target: this.canvas, event: 'mousemove',  handler: onMouseMove });
    this._listeners.push({ target: this.canvas, event: 'mouseleave', handler: onMouseLeave });

    const updateHover = (now) => {
      if (!hoverInfo) return;
      if (now - hoverThrottle < 80 || !lastHoverEvent) return;
      hoverThrottle = now;
      const rect = this.canvas.getBoundingClientRect();
      hoverMouse.x =  ((lastHoverEvent.clientX - rect.left) / rect.width)  * 2 - 1;
      hoverMouse.y = -((lastHoverEvent.clientY - rect.top)  / rect.height) * 2 + 1;
      hoverRay.setFromCamera(hoverMouse, this.camera);
      const hits = planetRenderer.mesh ? hoverRay.intersectObject(planetRenderer.mesh) : [];
      if (hits.length === 0) { hoverInfo.classList.add('hidden'); return; }
      hoverNormal.copy(hits[0].point).normalize();
      const climate = world.getClimateAt(hoverNormal);
      const cellIdx = worldPosToCell(hoverNormal);
      const cell = world.cells[cellIdx];
      hoverInfo.classList.remove('hidden');
      hoverBiome.textContent = cell ? (BIOME_NAMES[cell.biome] ?? '?') : '?';
      hoverTemp.textContent  = climate.toFixed(2) + '°';
    };

    // Click → pick animal
    const raycaster = new THREE.Raycaster();
    raycaster.params.Mesh.threshold = 0.5;
    const mouse = new THREE.Vector2();
    let dragMoved = false;
    let downPos = null;

    const onPointerDown = (e) => { downPos = { x: e.clientX, y: e.clientY }; dragMoved = false; };
    const onPointerMove = (e) => {
      if (downPos && (Math.abs(e.clientX - downPos.x) > 4 || Math.abs(e.clientY - downPos.y) > 4)) dragMoved = true;
    };
    const onPointerUp = (e) => {
      if (dragMoved) return;
      const rect = this.canvas.getBoundingClientRect();
      mouse.x =  ((e.clientX - rect.left) / rect.width)  * 2 - 1;
      mouse.y = -((e.clientY - rect.top)  / rect.height) * 2 + 1;
      raycaster.setFromCamera(mouse, this.camera);
      const hits = raycaster.intersectObjects(animalRenderer.getMeshes(), false);
      if (hits.length > 0) {
        const animal = animalRenderer.animalFromIntersection(hits[0]);
        if (animal) { detailPanel.show(animal); return; }
      }
      detailPanel.hide();
    };
    this.canvas.addEventListener('pointerdown', onPointerDown);
    this.canvas.addEventListener('pointermove', onPointerMove);
    this.canvas.addEventListener('pointerup',   onPointerUp);
    this._listeners.push({ target: this.canvas, event: 'pointerdown', handler: onPointerDown });
    this._listeners.push({ target: this.canvas, event: 'pointermove', handler: onPointerMove });
    this._listeners.push({ target: this.canvas, event: 'pointerup',   handler: onPointerUp });

    // Expose for debugging
    window.__sim = { world, logger, ALL_CONFIGS: creatureConfigs, statsPanel, detailPanel };

    // --- Loop ---
    const SIM_DT = SIM_TICK_MS / 1000;
    const MAX_TICKS_PER_FRAME = 8;
    // Headless mode: cap wall-clock time spent ticking per frame so the browser
    // stays responsive and you can flip back to play. ~14ms ≈ 60Hz with slack.
    const HEADLESS_TIME_BUDGET_MS = 14;
    const HEADLESS_MAX_TICKS      = 400;   // hard ceiling per frame as a safety net
    let lastTime  = performance.now();
    let simAccum  = 0;
    let statTimer = 0;
    let plantTimer = 1.0;
    let lastTickRealMs = performance.now();
    let wasHeadless = false;

    // Headless telemetry — measured every second
    let hlTickCount = 0;
    let hlMeasureStart = performance.now();

    const loop = (now) => {
      if (!this._running) return;
      this._rafHandle = requestAnimationFrame(loop);

      const realDt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      const headless = isHeadlessSpeed(simSpeed);

      if (headless) {
        // Two limits at once:
        //   1. Time budget: never spend more than HEADLESS_TIME_BUDGET_MS per
        //      frame, so the browser stays responsive and the user can click
        //      Play/Pause without lag.
        //   2. Target multiplier: if the user picked HL×16, advance sim by at
        //      most realDt*16 seconds per real second. HL×MAX = Infinity = no
        //      target cap, only the time budget.
        const target = headlessTarget(simSpeed);
        simAccum += realDt * target;
        const deadline = performance.now() + HEADLESS_TIME_BUDGET_MS;
        let ticks = 0;
        while (ticks < HEADLESS_MAX_TICKS
               && performance.now() < deadline
               && (target === Infinity || simAccum >= SIM_DT)) {
          world.currentRealMs = now;
          world.tick(SIM_DT);
          logger.tick(SIM_DT);
          if (target !== Infinity) simAccum -= SIM_DT;
          ticks++;
        }
        if (target === Infinity) simAccum = 0;   // don't accumulate debt at MAX
        if (ticks > 0) lastTickRealMs = now;

        // Telemetry: how many ticks/sec are we actually achieving? Show it on the label.
        hlTickCount += ticks;
        if (now - hlMeasureStart >= 1000) {
          const hz = hlTickCount * 1000 / (now - hlMeasureStart);
          this._simControls?.setAchievedHz(hz);
          hlTickCount = 0;
          hlMeasureStart = now;
        }

        // Sun direction must still advance so cells get correct freeze/temp at night
        const sunAngle = (world.simTime / world.dayLengthSec) * Math.PI * 2;
        const tilt = cfg.worldConfig?.params?.axialTilt ?? 0.26;
        const sx = Math.cos(sunAngle) * Math.cos(tilt);
        const sy = Math.sin(tilt);
        const sz = Math.sin(sunAngle) * Math.cos(tilt);
        world.sunDirection.set(sx, sy, sz).normalize();

        // Cheap UI updates only (no Three.js render, no canvas raycasts).
        statTimer += realDt;
        if (statTimer > 0.5) {
          statsPanel.update(world);
          statTimer = 0;
        }
        wasHeadless = true;
        return;     // skip all rendering paths
      }

      // First non-headless frame after a headless run: scrub the accumulator
      // and telemetry so normal-speed math starts clean.
      if (wasHeadless) {
        simAccum = 0;
        hlTickCount = 0;
        hlMeasureStart = now;
        wasHeadless = false;
      }

      if (simSpeed > 0) {
        simAccum += realDt * simSpeed;
        const ticks = Math.min(Math.floor(simAccum / SIM_DT), MAX_TICKS_PER_FRAME);
        simAccum -= ticks * SIM_DT;
        for (let i = 0; i < ticks; i++) {
          // World.tick now snapshots _prevNormal per-animal (only when they actually
          // tick under the stagger) and stamps _lastTickRealMs. No outer loop here.
          world.currentRealMs = now;
          world.tick(SIM_DT);
          logger.tick(SIM_DT);
        }
        if (ticks > 0) lastTickRealMs = now;
      }

      const sunAngle = (world.simTime / world.dayLengthSec) * Math.PI * 2;
      const tilt = cfg.worldConfig?.params?.axialTilt ?? 0.26;
      const sunDist = PLANET_RADIUS * 4;
      const sx = Math.cos(sunAngle) * Math.cos(tilt);
      const sy = Math.sin(tilt);
      const sz = Math.sin(sunAngle) * Math.cos(tilt);
      this.sun.position.set(sx * sunDist, sy * sunDist, sz * sunDist);
      this.moon.position.set(-sx * sunDist, sy * sunDist * 0.5, -sz * sunDist);
      world.sunDirection.set(sx, sy, sz).normalize();

      // Expose timing state so Animal.getInterpNormal can compute its own per-animal alpha
      // (the global alpha would freeze for 200ms between an animal's tick under stagger 1/3).
      world.renderRealMs       = now;
      world.animalTickPeriodMs = (SIM_TICK_MS * 3) / Math.max(0.1, simSpeed);

      // alpha kept around as a fallback for renderers that don't yet know about per-animal timing
      let alpha = 1;
      if (simSpeed > 0) {
        const tickRealMs = SIM_TICK_MS / simSpeed;
        alpha = Math.min(1, (now - lastTickRealMs) / tickRealMs);
      }

      animalRenderer.update(world.animals, realDt, this.camera, alpha);
      carcassRenderer.update(world.carcasses);
      hpBarRenderer.update(world.animals, ANIMAL_SIZE_REF, this.camera, alpha);
      cloudRenderer.update(world.hydro?.clouds ?? [], this.camera, world.sunDirection);
      cloudShadowRenderer.update(world.hydro?.clouds ?? [], world.sunDirection);

      plantTimer += realDt;
      if (plantTimer > 0.3) {
        plantRenderer.update();
        frozenRenderer.update(world.cells);
        plantTimer = 0;
      }

      const sel = detailPanel.animal;
      if (sel && !sel.isDead) {
        selRing.visible = true;
        const cellRadius = world.cells[sel.cellIdx]?.visualHeight ?? PLANET_RADIUS;
        const surfaceOffset = cellRadius + 0.5;
        const selNormal = sel.getInterpNormal ? sel.getInterpNormal(alpha) : sel.surfaceNormal;
        selRing.position.copy(selNormal).multiplyScalar(surfaceOffset);
        selRing.lookAt(0, 0, 0);
      } else {
        selRing.visible = false;
        if (sel?.isDead) detailPanel.hide();
      }

      statTimer += realDt;
      if (statTimer > 0.2) {
        statsPanel.update(world);
        detailPanel.refresh();
        statTimer = 0;
      }

      cameraController.update();
      this.controls.update();
      updateHover(now);
      this.renderer.render(this.scene, this.camera);
    };

    this._running = true;
    this._loop = loop;
    this._rafHandle = requestAnimationFrame(loop);

    // Save handles for dispose
    this._handles = {
      planetRenderer, plantRenderer, frozenRenderer, carcassRenderer,
      animalRenderer, hpBarRenderer, cloudRenderer, cloudShadowRenderer, world, logger,
    };
  }

  stop() {
    this._running = false;
    if (this._rafHandle != null) cancelAnimationFrame(this._rafHandle);
    this._rafHandle = null;
  }

  dispose() {
    this.stop();
    for (const { target, event, handler } of this._listeners) {
      target.removeEventListener(event, handler);
    }
    this._listeners = [];
    for (const obj of this._sceneObjects) {
      this.scene.remove(obj);
    }
    this._sceneObjects = [];
    // PlanetRenderer owns a skirt sphere that ISN'T in _sceneObjects;
    // its own dispose() removes both planet mesh + skirt to avoid leftover
    // large spheres enclosing smaller new planets on next sim start.
    this._handles?.planetRenderer?.dispose?.();
    this._handles?.cloudRenderer?.dispose?.();
    this._handles?.cloudShadowRenderer?.dispose?.();
    // Best-effort: hide panels (DOM survives for next runner)
    document.getElementById('detail-panel')?.classList.add('hidden');
    document.getElementById('hover-info')?.classList.add('hidden');
  }
}
