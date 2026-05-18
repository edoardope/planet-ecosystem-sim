import { initScene } from './render/SceneSetup.js';
import { AppState }  from './app/AppState.js';

/**
 * Bootstrap: spin up the Three.js scene and hand control to AppState.
 *
 * Phase 1: AppState boots directly into a default simulation (same behavior
 * as the legacy main()). Later phases swap that for the intro animation +
 * main menu flow.
 */
async function main() {
  setProgress(15);
  const canvas = document.getElementById('canvas');
  const { renderer, scene, camera, controls, sun, moon } = initScene(canvas);

  setProgress(45);
  const app = new AppState({ renderer, scene, camera, controls, sun, moon, canvas });
  window.__app = app;

  setProgress(75);
  app.boot();

  setProgress(100);
  setTimeout(() => {
    const loading = document.getElementById('loading');
    if (loading) loading.style.display = 'none';
  }, 250);
}

function setProgress(pct) {
  const fill = document.getElementById('loading-fill');
  if (fill) fill.style.width = pct + '%';
  const txt = document.getElementById('loading-text');
  if (txt) {
    if (pct < 40)      txt.textContent = 'Initializing scene...';
    else if (pct < 70) txt.textContent = 'Loading creatures...';
    else if (pct < 95) txt.textContent = 'Starting simulation...';
    else               txt.textContent = 'Ready!';
  }
}

main().catch(console.error);
