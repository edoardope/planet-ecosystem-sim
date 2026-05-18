export class StateMachine {
  constructor(states, initialState) {
    this.states = states;
    this.current = initialState;
    this.elapsed = 0;
    this.recent  = [];     // ring buffer of last N transitions for inspection
  }

  update(animal, world, dt) {
    this.elapsed += dt;
    const state = this.states[this.current];
    if (!state) return;

    state.action(animal, world, dt);

    for (const tr of state.transitions) {
      if (tr.condition(animal, world)) {
        const from = this.current;
        state.onExit?.(animal, world);
        tr.onTrigger?.(animal, world);   // fire BEFORE switching state, so onEnter sees updated target
        this.current = tr.target;
        this.elapsed = 0;
        this.states[this.current]?.onEnter?.(animal, world);
        // Trace transition (cheap: only on actual state change)
        this.recent.push({ from, to: tr.target, at: world.simTime });
        if (this.recent.length > 12) this.recent.shift();
        break;
      }
    }
  }
}

export const States = {
  WANDERING:    'WANDERING',
  HUNGRY:       'HUNGRY',
  EATING:       'EATING',
  THIRSTY:      'THIRSTY',
  DRINKING:     'DRINKING',
  TIRED:        'TIRED',
  SLEEPING:     'SLEEPING',
  SEEKING_MATE: 'SEEKING_MATE',
  MATING:       'MATING',
  HUNTING:      'HUNTING',
  ATTACKING:    'ATTACKING',
  CONSUMING_CARCASS: 'CONSUMING_CARCASS',
  FLEEING:      'FLEEING',
  SEEKING_CLIMATE: 'SEEKING_CLIMATE',
};
