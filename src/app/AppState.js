import { CreatureLibrary } from '../persistence/CreatureLibrary.js';
import { WorldLibrary, DEFAULT_WORLD_PARAMS } from '../persistence/WorldLibrary.js';
import { SimRunner } from './SimRunner.js';
import { IntroAnimation } from './IntroAnimation.js';
import { MainMenu } from '../screens/MainMenu.js';
import { WorldsScreen } from '../screens/WorldsScreen.js';
import { CreaturesScreen } from '../screens/CreaturesScreen.js';
import { SimulationBuilder } from '../screens/SimulationBuilder.js';
import { PauseMenu } from '../screens/PauseMenu.js';

export const States = {
  BOOT_INTRO:         'BOOT_INTRO',
  MAIN_MENU:          'MAIN_MENU',
  WORLDS_SCREEN:      'WORLDS_SCREEN',
  CREATURES_SCREEN:   'CREATURES_SCREEN',
  CREATURE_EDITOR:    'CREATURE_EDITOR',
  SIMULATION_BUILDER: 'SIMULATION_BUILDER',
  RUNNING:            'RUNNING',
  PAUSED_MENU:        'PAUSED_MENU',
};

/**
 * AppState — central screen router for the application.
 *
 * Owns: the Three.js scene/camera/renderer wrapping, the current SimRunner (if any),
 * and the current screen identifier. Phase 1 only wires the RUNNING path; later
 * phases will attach BOOT_INTRO, MAIN_MENU and the editors.
 */
export class AppState {
  constructor({ scene, camera, canvas, controls, renderer, sun, moon }) {
    this.scene  = scene;
    this.camera = camera;
    this.canvas = canvas;
    this.controls = controls;
    this.renderer = renderer;
    this.sun  = sun;
    this.moon = moon;

    this.current   = null;
    this.simRunner = null;

    // Seed the creature library on first boot so editors/builders see the base species.
    CreatureLibrary.ensureSeeded();
  }

  /** Begin the app: play intro → show main menu (keep preview planet visible). */
  async boot() {
    this.current = States.BOOT_INTRO;
    const intro = new IntroAnimation({
      scene: this.scene, camera: this.camera,
      renderer: this.renderer, controls: this.controls,
    });
    this._intro = intro;
    await intro.play();
    // intentionally do NOT dispose — the preview planet stays as backdrop
    // for the main menu. It'll be torn down when a sim starts.
    this.showMainMenu();
  }

  showMainMenu() {
    this.current = States.MAIN_MENU;
    if (!this._mainMenu) {
      this._mainMenu = new MainMenu({
        onSelect: (target) => this._onMenuSelect(target),
      });
    }
    this._mainMenu.show();
    this._renderIdlePlanet();
  }

  hideMainMenu() {
    this._mainMenu?.hide();
  }

  _onMenuSelect(target) {
    switch (target) {
      case 'worlds':
        this.hideMainMenu();
        this.showWorldsScreen();
        break;
      case 'creatures':
        this.hideMainMenu();
        this.showCreaturesScreen();
        break;
      case 'simulations':
        this.hideMainMenu();
        this.showSimulationBuilder();
        break;
    }
  }

  showWorldsScreen() {
    this.current = States.WORLDS_SCREEN;
    if (!this._worldsScreen) {
      this._worldsScreen = new WorldsScreen({
        onBack: () => { this._worldsScreen.hide(); this.showMainMenu(); },
      });
    }
    this._worldsScreen.show();
  }

  showCreaturesScreen() {
    this.current = States.CREATURES_SCREEN;
    if (!this._creaturesScreen) {
      this._creaturesScreen = new CreaturesScreen({
        onBack: () => { this._creaturesScreen.hide(); this.showMainMenu(); },
      });
    }
    this._creaturesScreen.show();
  }

  showSimulationBuilder() {
    this.current = States.SIMULATION_BUILDER;
    if (!this._simBuilder) {
      this._simBuilder = new SimulationBuilder({
        onBack:  () => { this._simBuilder.hide(); this.showMainMenu(); },
        onStart: (cfg) => this.startSimulation(cfg),
      });
    }
    this._simBuilder.show();
  }

  /** ESC handler for pause/resume during RUNNING. */
  _installPauseHandler() {
    if (this._escHandler) return;
    this._escHandler = (e) => {
      if (e.key !== 'Escape') return;
      if (this.current === States.RUNNING)        this.pauseSimulation();
      else if (this.current === States.PAUSED_MENU) this.resumeSimulation();
    };
    window.addEventListener('keydown', this._escHandler);
  }

  pauseSimulation() {
    if (!this.simRunner) return;
    this.simRunner.stop();
    this.current = States.PAUSED_MENU;
    if (!this._pauseMenu) {
      this._pauseMenu = new PauseMenu({
        onResume:     () => this.resumeSimulation(),
        onBackToMenu: () => this.returnToMainMenu(),
      });
    }
    this._pauseMenu.show();
  }

  resumeSimulation() {
    if (!this.simRunner) return;
    this._pauseMenu?.hide();
    this.simRunner.start();
    this.current = States.RUNNING;
  }

  returnToMainMenu() {
    this._pauseMenu?.hide();
    if (this.simRunner) {
      this.simRunner.dispose();
      this.simRunner = null;
    }
    this.showMainMenu();
    this._renderIdlePlanet();
  }

  /**
   * Keep rendering an empty rotating planet behind the menu (so the overlay
   * has something dynamic underneath). Lightweight RAF loop, no sim ticking.
   */
  _renderIdlePlanet() {
    if (this._idleRAF) return;     // already running
    const renderOnce = () => {
      this._idleRAF = requestAnimationFrame(renderOnce);
      if (this.current === States.RUNNING) {
        // SimRunner has taken over rendering; stop the idle loop.
        cancelAnimationFrame(this._idleRAF);
        this._idleRAF = null;
        return;
      }
      this.controls?.update();
      this.renderer.render(this.scene, this.camera);
    };
    this._idleRAF = requestAnimationFrame(renderOnce);
  }

  /** Compose a default sim config from all stored creatures (= the 8 base species). */
  buildDefaultSimulationConfig() {
    const creatures = CreatureLibrary.list().map(rec => ({
      config: CreatureLibrary.toRuntimeConfig(rec),
      count:  rec.initialCount,
    }));
    const worldConfig = {
      seed: 1337,
      params: { ...DEFAULT_WORLD_PARAMS },
    };
    return { worldConfig, creatures };
  }

  startDefaultSimulation() {
    const config = this.buildDefaultSimulationConfig();
    this.startSimulation(config);
  }

  startSimulation(simulationConfig) {
    // Tear down idle preview planet (from intro) and any prior sim before starting fresh.
    if (this._intro) { this._intro.dispose(); this._intro = null; }
    if (this.simRunner) {
      this.simRunner.dispose();
      this.simRunner = null;
    }
    this.simRunner = new SimRunner({
      scene: this.scene, camera: this.camera, canvas: this.canvas,
      controls: this.controls, renderer: this.renderer, sun: this.sun, moon: this.moon,
      simulationConfig,
    });
    this.simRunner.start();
    this.current = States.RUNNING;
    this._installPauseHandler();
  }
}
