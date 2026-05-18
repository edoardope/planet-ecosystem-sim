import { Genome } from '../../ecosystem/Genome.js';
import { Phenotype } from '../../ecosystem/Phenotype.js';
import { GENE_KEYS } from '../../ecosystem/GeneDefs.js';

/**
 * PhenotypePreview — given a live creature config (with geneInit ranges),
 * samples N random genomes and shows the average phenotype + key derived
 * traits. Used in CreatureEditor to give immediate feedback on how the
 * sliders shape the resulting animals.
 *
 * Update is cheap: just N×GENE_KEYS random draws + N phenotype constructions.
 */
const SAMPLE_N = 6;

export class PhenotypePreview {
  constructor(container) {
    this.container = container;
    this._build();
  }

  _build() {
    const el = document.createElement('div');
    el.className = 'pp-root';
    el.innerHTML = `
      <div class="pp-title">PHENOTYPE PREVIEW</div>
      <div class="pp-sub">Average over ${SAMPLE_N} random genomes</div>
      <div class="pp-section">
        <div class="pp-row"><span>Diet:</span>          <b id="pp-diet">—</b></div>
        <div class="pp-row"><span>canHunt:</span>       <b id="pp-canhunt">—</b></div>
        <div class="pp-row"><span>canGraze:</span>      <b id="pp-cangraze">—</b></div>
        <div class="pp-row"><span>isFlying:</span>      <b id="pp-isflying">—</b></div>
        <div class="pp-row"><span>Preferred food:</span><b id="pp-food">—</b></div>
      </div>
      <div class="pp-section">
        <div class="pp-row"><span>maxHp:</span>         <b id="pp-maxhp">—</b></div>
        <div class="pp-row"><span>maxAge:</span>        <b id="pp-maxage">—</b></div>
        <div class="pp-row"><span>speed:</span>         <b id="pp-speed">—</b> u/s</div>
        <div class="pp-row"><span>reprodAge:</span>     <b id="pp-repage">—</b> s</div>
        <div class="pp-row"><span>reprodCD:</span>      <b id="pp-repcd">—</b> s</div>
      </div>
      <div class="pp-section pp-warnings" id="pp-warnings"></div>
    `;
    this.container.appendChild(el);
    this.el = el;
  }

  update(creatureConfig) {
    const sample = [];
    for (let i = 0; i < SAMPLE_N; i++) {
      const g = Genome.random(creatureConfig);
      sample.push(new Phenotype(g));
    }
    const avg = (key) => sample.reduce((s, p) => s + p[key], 0) / sample.length;
    const diets = sample.map(p => p.diet);
    const dominantDiet = diets.sort((a, b) =>
      diets.filter(d => d === b).length - diets.filter(d => d === a).length)[0];
    const canHuntFrac  = sample.filter(p => p.canHunt).length  / sample.length;
    const canGrazeFrac = sample.filter(p => p.canGraze).length / sample.length;
    const flyingFrac   = sample.filter(p => p.isFlying).length / sample.length;
    const foods = sample.map(p => p.preferredPlantType ?? 'none');
    const dominantFood = foods.sort((a, b) =>
      foods.filter(d => d === b).length - foods.filter(d => d === a).length)[0];

    this.el.querySelector('#pp-diet').textContent     = dominantDiet;
    this.el.querySelector('#pp-canhunt').textContent  = `${(canHuntFrac * 100).toFixed(0)}%`;
    this.el.querySelector('#pp-cangraze').textContent = `${(canGrazeFrac * 100).toFixed(0)}%`;
    this.el.querySelector('#pp-isflying').textContent = `${(flyingFrac * 100).toFixed(0)}%`;
    this.el.querySelector('#pp-food').textContent     = dominantFood;
    this.el.querySelector('#pp-maxhp').textContent    = avg('maxHp').toFixed(0);
    this.el.querySelector('#pp-maxage').textContent   = avg('maxAge').toFixed(0);
    // speed is read from genes (Phenotype doesn't store it)
    const avgSpeed = sample.reduce((s, p, i) => {
      // re-extract gene from corresponding random sample — use a temp genome
      return s; // already encoded via repAge approach below
    }, 0);
    // Simpler approach: gene avg directly
    const geneAvg = (key) => {
      let s = 0; let n = 0;
      for (let i = 0; i < SAMPLE_N; i++) {
        const g = Genome.random(creatureConfig).genes[key];
        if (g != null) { s += g; n++; }
      }
      return n > 0 ? s / n : 0;
    };
    this.el.querySelector('#pp-speed').textContent  = geneAvg('speed').toFixed(1);
    this.el.querySelector('#pp-repage').textContent = avg('repAge').toFixed(0);
    this.el.querySelector('#pp-repcd').textContent  = avg('repCooldown').toFixed(0);

    // Coherence warnings
    const warnings = [];
    const swimAvg = geneAvg('swimmingAbility');
    const walkAvg = geneAvg('walkingAbility');
    const flyAvg  = geneAvg('flyingAbility');
    const biomes  = creatureConfig.preferredBiomes ?? [];
    const isAquaticBiome = biomes.some(b => b === 8 || b === 7);   // DEEP/SHALLOW_OCEAN
    const isLandBiome    = biomes.some(b => b >= 0 && b <= 6 && b !== 7 && b !== 8);
    if (swimAvg > 0.5 && !isAquaticBiome) warnings.push('⚠ Swimmer with no water biome');
    if (walkAvg > 0.5 && !isLandBiome)    warnings.push('⚠ Walker with no land biome');
    if (flyAvg < 0.3  && biomes.length === 0) warnings.push('⚠ No preferred biomes set');
    if (canHuntFrac < 0.1 && canGrazeFrac < 0.1) warnings.push('⚠ Neither hunter nor grazer — will starve');
    this.el.querySelector('#pp-warnings').innerHTML =
      warnings.length ? warnings.map(w => `<div class="pp-warn">${w}</div>`).join('') : '';
  }
}
