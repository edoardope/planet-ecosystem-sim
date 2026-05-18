let _carcassId = 0;

export class Carcass {
  constructor(species, surfaceNormal, foodValue, planetRadius) {
    this.id = _carcassId++;
    this.species = species;
    this.surfaceNormal = surfaceNormal.clone().normalize();
    this.worldPos = this.surfaceNormal.clone().multiplyScalar(planetRadius);
    this.maxFood = foodValue;
    this.remainingFood = foodValue;
    this.timeAlive = 0;
    this.decayLifetime = 35;       // seconds — carcasses rot quickly
    this.cellIdx = -1;
    this.isExpired = false;
  }

  tick(dt) {
    this.timeAlive += dt;
    // Natural rot: food shrinks over time even if uneaten — visual decay
    const rotRate = this.maxFood / this.decayLifetime * 0.8;
    this.remainingFood = Math.max(0, this.remainingFood - rotRate * dt);
    if (this.timeAlive > this.decayLifetime || this.remainingFood <= 0.01) {
      this.isExpired = true;
    }
  }

  // For consistency with prey targeting code
  get isDead() { return true; }
  get hp() { return 0; }
}
