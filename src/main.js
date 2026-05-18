import * as THREE          from 'three';
import { initScene }       from './render/SceneSetup.js';
import { createNoiseFunctions } from './planet/TerrainNoise.js';
import { generatePlanet, worldPosToCell }  from './planet/PlanetGeometry.js';
import { PlanetRenderer }  from './planet/PlanetRenderer.js';
import { BIOME_NAMES }     from './constants.js';
import { PlantRenderer }   from './render/PlantRenderer.js';
import { CarcassRenderer } from './render/CarcassRenderer.js';
import { HpBarRenderer }   from './render/HpBarRenderer.js';
import { FrozenRenderer }  from './render/FrozenRenderer.js';
import { World }           from './ecosystem/World.js';
import { AnimalRenderer }  from './render/AnimalRenderer.js';
import { StatsPanel }      from './ui/StatsPanel.js';
import { SimControls }     from './ui/SimControls.js';
import { DetailPanel }     from './ui/DetailPanel.js';
import { CameraController } from './ui/CameraController.js';
import { LogPanel }        from './ui/LogPanel.js';
import { AnalyticsPanel }  from './ui/AnalyticsPanel.js';
import { SimulationLogger } from './logging/SimulationLogger.js';
import { randomSurfaceNormal } from './ecosystem/Animal.js';
import { PLANET_RADIUS }   from './constants.js';

// Species
import { Rabbit, RABBIT_CONFIG } from './ecosystem/species/Rabbit.js';
import { Deer,   DEER_CONFIG   } from './ecosystem/species/Deer.js';
import { Wolf,   WOLF_CONFIG   } from './ecosystem/species/Wolf.js';
import { Bear,   BEAR_CONFIG   } from './ecosystem/species/Bear.js';
import { Fish,   FISH_CONFIG   } from './ecosystem/species/Fish.js';
import { Shark,  SHARK_CONFIG  } from './ecosystem/species/Shark.js';
import { Dolphin, DOLPHIN_CONFIG } from './ecosystem/species/Dolphin.js';
import { Eagle,  EAGLE_CONFIG   } from './ecosystem/species/Eagle.js';

import { SIM_TICK_MS } from './constants.js';

const ALL_CONFIGS  = [RABBIT_CONFIG, DEER_CONFIG, WOLF_CONFIG, BEAR_CONFIG, EAGLE_CONFIG, FISH_CONFIG, DOLPHIN_CONFIG, SHARK_CONFIG];
const ALL_CLASSES  = { Rabbit, Deer, Wolf, Bear, Eagle, Fish, Dolphin, Shark };

async function main() {
  setProgress(10);

  const canvas = document.getElementById('canvas');
  const { renderer, scene, camera, controls, sun, moon } = initScene(canvas);

  setProgress(20);

  // Generate planet
  const { heightNoise, moistureNoise, plantNoise, seaPlantNoise } = createNoiseFunctions(1337);
  setProgress(35);
  const cells = generatePlanet(heightNoise, moistureNoise, plantNoise, seaPlantNoise);
  setProgress(60);

  const planetRenderer = new PlanetRenderer(scene, cells);
  setProgress(75);

  // World
  const world = new World(cells);

  // Register species factories
  const factories = {
    Rabbit: (n, g) => new Rabbit(n, g),
    Deer:   (n, g) => new Deer(n, g),
    Wolf:   (n, g) => new Wolf(n, g),
    Bear:   (n, g) => new Bear(n, g),
    Fish:    (n, g) => new Fish(n, g),
    Dolphin: (n, g) => new Dolphin(n, g),
    Shark:   (n, g) => new Shark(n, g),
    Eagle:   (n, g) => new Eagle(n, g),
  };
  for (const [name, factory] of Object.entries(factories)) {
    world.registerSpecies(name, factory);
  }

  // Spawn initial animals on preferred biomes
  for (const cfg of ALL_CONFIGS) {
    for (let i = 0; i < cfg.initialCount; i++) {
      const norm = world._randomPreferredNormal(cfg.name);
      world.addAnimal(factories[cfg.name](norm));
    }
  }

  setProgress(90);

  const plantRenderer   = new PlantRenderer(scene, cells);
  const frozenRenderer  = new FrozenRenderer(scene);
  const carcassRenderer = new CarcassRenderer(scene);
  const animalRenderer  = new AnimalRenderer(scene, ALL_CONFIGS);
  const hpBarRenderer   = new HpBarRenderer(scene);
  const ANIMAL_SIZE_REF = 2.4; // must match AnimalRenderer's constant
  const cameraController = new CameraController(camera, controls, canvas);
  const statsPanel     = new StatsPanel(ALL_CONFIGS);
  const detailPanel    = new DetailPanel(cameraController);
  const logger         = new SimulationLogger(world, ALL_CONFIGS);
  new LogPanel(logger);
  new AnalyticsPanel(logger, ALL_CONFIGS);
  // Expose for debugging/inspection
  window.__sim = { world, logger, ALL_CONFIGS, statsPanel, detailPanel };

  let simSpeed = 1;
  new SimControls(s => { simSpeed = s; });

  // --- Selection: ring highlight on selected animal ---
  const selRingGeo = new THREE.TorusGeometry(4.5, 0.35, 6, 20);
  const selRingMat = new THREE.MeshBasicMaterial({ color: 0xffcc66, transparent: true, opacity: 0.9 });
  const selRing    = new THREE.Mesh(selRingGeo, selRingMat);
  selRing.visible  = false;
  scene.add(selRing);

  // --- Hover: raycast against planet → show biome + temperature ---
  const hoverInfo = document.getElementById('hover-info');
  const hoverBiome = document.getElementById('hover-biome');
  const hoverTemp  = document.getElementById('hover-temp');
  const hoverRay   = new THREE.Raycaster();
  const hoverMouse = new THREE.Vector2();
  const hoverNormal = new THREE.Vector3();
  let hoverThrottle = 0;
  let lastHoverEvent = null;
  canvas.addEventListener('mousemove', e => { lastHoverEvent = e; });
  canvas.addEventListener('mouseleave', () => {
    lastHoverEvent = null;
    hoverInfo.classList.add('hidden');
  });

  function updateHover(now) {
    if (now - hoverThrottle < 80 || !lastHoverEvent) return;
    hoverThrottle = now;
    const rect = canvas.getBoundingClientRect();
    hoverMouse.x =  ((lastHoverEvent.clientX - rect.left) / rect.width)  * 2 - 1;
    hoverMouse.y = -((lastHoverEvent.clientY - rect.top)  / rect.height) * 2 + 1;
    hoverRay.setFromCamera(hoverMouse, camera);
    const hits = planetRenderer.mesh ? hoverRay.intersectObject(planetRenderer.mesh) : [];
    if (hits.length === 0) {
      hoverInfo.classList.add('hidden');
      return;
    }
    hoverNormal.copy(hits[0].point).normalize();
    const climate = world.getClimateAt(hoverNormal);
    const cellIdx = worldPosToCell(hoverNormal);
    const cell = world.cells[cellIdx];
    hoverInfo.classList.remove('hidden');
    hoverBiome.textContent = cell ? (BIOME_NAMES[cell.biome] ?? '?') : '?';
    hoverTemp.textContent  = climate.toFixed(2) + '°';
  }

  // --- Click → raycast → pick animal ---
  const raycaster = new THREE.Raycaster();
  raycaster.params.Mesh.threshold = 0.5;
  const mouse = new THREE.Vector2();
  let dragMoved = false;
  let downPos = null;
  canvas.addEventListener('pointerdown', e => { downPos = { x: e.clientX, y: e.clientY }; dragMoved = false; });
  canvas.addEventListener('pointermove', e => {
    if (downPos && (Math.abs(e.clientX - downPos.x) > 4 || Math.abs(e.clientY - downPos.y) > 4)) dragMoved = true;
  });
  canvas.addEventListener('pointerup', e => {
    if (dragMoved) return;
    const rect = canvas.getBoundingClientRect();
    mouse.x =  ((e.clientX - rect.left) / rect.width)  * 2 - 1;
    mouse.y = -((e.clientY - rect.top)  / rect.height) * 2 + 1;
    raycaster.setFromCamera(mouse, camera);
    const hits = raycaster.intersectObjects(animalRenderer.getMeshes(), false);
    if (hits.length > 0) {
      const animal = animalRenderer.animalFromIntersection(hits[0]);
      if (animal) {
        detailPanel.show(animal);
        return;
      }
    }
    detailPanel.hide();
  });

  setProgress(100);
  setTimeout(() => {
    document.getElementById('loading').style.display = 'none';
  }, 300);

  // --- Loops ---
  const SIM_DT  = SIM_TICK_MS / 1000;
  let lastTime  = performance.now();
  let simAccum  = 0;
  const MAX_TICKS_PER_FRAME = 8;

  let statTimer = 0;
  let plantTimer = 1.0; // trigger first update on frame 1
  let lastTickRealMs = performance.now();

  function loop(now) {
    requestAnimationFrame(loop);

    const realDt = Math.min((now - lastTime) / 1000, 0.1);
    lastTime = now;

    // Simulation ticks
    if (simSpeed > 0) {
      simAccum += realDt * simSpeed;
      const ticks = Math.min(Math.floor(simAccum / SIM_DT), MAX_TICKS_PER_FRAME);
      simAccum -= ticks * SIM_DT;
      for (let i = 0; i < ticks; i++) {
        // Snapshot previous positions BEFORE tick for interpolation
        for (const a of world.animals) {
          if (!a._prevNormal) continue;
          a._prevNormal.copy(a.surfaceNormal);
        }
        world.tick(SIM_DT);
        logger.tick(SIM_DT);
      }
      if (ticks > 0) lastTickRealMs = now;
    }

    // Day/night cycle: rotate sun around the planet (axial tilt ~15°)
    const sunAngle = (world.simTime / world.dayLengthSec) * Math.PI * 2;
    const tilt = 0.26; // ~15°
    const sunDist = PLANET_RADIUS * 4;
    const sx = Math.cos(sunAngle) * Math.cos(tilt);
    const sy = Math.sin(tilt);
    const sz = Math.sin(sunAngle) * Math.cos(tilt);
    sun.position.set(sx * sunDist, sy * sunDist, sz * sunDist);
    moon.position.set(-sx * sunDist, sy * sunDist * 0.5, -sz * sunDist);
    world.sunDirection.set(sx, sy, sz).normalize();

    // Interpolation alpha between sim ticks (smooth 60fps movement from 10Hz sim)
    let alpha = 1;
    if (simSpeed > 0) {
      const tickRealMs = SIM_TICK_MS / simSpeed;
      alpha = Math.min(1, (now - lastTickRealMs) / tickRealMs);
    }

    // Update visuals (camera + alpha for billboarding + interpolation)
    animalRenderer.update(world.animals, realDt, camera, alpha);
    carcassRenderer.update(world.carcasses);
    hpBarRenderer.update(world.animals, ANIMAL_SIZE_REF, camera, alpha);
    // Plants change slowly — refresh every ~0.3s to save CPU
    plantTimer += realDt;
    if (plantTimer > 0.3) {
      plantRenderer.update();
      frozenRenderer.update(world.cells);   // snow/ice overlay
      plantTimer = 0;
    }

    // Update selection ring
    const sel = detailPanel.animal;
    if (sel && !sel.isDead) {
      selRing.visible = true;
      const surfaceOffset = PLANET_RADIUS + 0.5;
      const selNormal = sel.getInterpNormal ? sel.getInterpNormal(alpha) : sel.surfaceNormal;
      selRing.position.copy(selNormal).multiplyScalar(surfaceOffset);
      selRing.lookAt(0, 0, 0);
    } else {
      selRing.visible = false;
      if (sel?.isDead) detailPanel.hide();
    }

    // Update UI at ~5 Hz
    statTimer += realDt;
    if (statTimer > 0.2) {
      statsPanel.update(world);
      detailPanel.refresh();
      statTimer = 0;
    }

    cameraController.update();
    controls.update();
    updateHover(now);
    renderer.render(scene, camera);
  }

  requestAnimationFrame(loop);
}

function setProgress(pct) {
  const fill = document.getElementById('loading-fill');
  if (fill) fill.style.width = pct + '%';
  const txt  = document.getElementById('loading-text');
  if (txt) {
    if (pct < 40)       txt.textContent = 'Generating planet...';
    else if (pct < 70)  txt.textContent = 'Building terrain...';
    else if (pct < 90)  txt.textContent = 'Spawning ecosystem...';
    else                txt.textContent = 'Ready!';
  }
}

main().catch(console.error);
