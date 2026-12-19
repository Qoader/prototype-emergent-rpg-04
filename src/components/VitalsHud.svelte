<script lang="ts">
  import type { ActorStatsSnapshot } from '../game/stats/actorStats';
  let { stats }: { stats: ActorStatsSnapshot } = $props();
  const bars = $derived([
    { key: 'hp', label: 'HP', value: stats.vitals.hp, max: stats.derived.maxHp },
    {
      key: 'stamina',
      label: 'Stamina',
      value: stats.vitals.stamina,
      max: stats.derived.maxStamina
    },
    { key: 'satiety', label: 'Food', value: stats.vitals.satiety, max: stats.vitals.satietyMax }
  ]);
</script>

<div class="vitals-hud" data-testid="vitals-hud" aria-label="Player condition">
  {#each bars as bar (bar.key)}
    <div class={`vital ${bar.key}`}>
      <span class="label">{bar.label}</span>
      <meter
        aria-label={bar.label}
        min="0"
        max={bar.max}
        value={bar.value}
        low={bar.max * 0.3}
        optimum={bar.max}
      ></meter>
      <span class="value" data-testid={`vital-${bar.key}`}>{Math.floor(bar.value)}/{bar.max}</span>
    </div>
  {/each}
  {#if stats.load.tier !== 'light' || stats.starving || stats.fatigued}
    <p class="conditions">
      {[
        stats.load.tier !== 'light' ? stats.load.tier : '',
        stats.fatigued ? 'exhausted' : '',
        stats.starving ? 'starving' : ''
      ]
        .filter(Boolean)
        .join(' · ')}
    </p>
  {/if}
</div>

<style>
  .vitals-hud {
    position: absolute;
    z-index: 3;
    top: max(0.75rem, env(safe-area-inset-top));
    left: max(0.75rem, env(safe-area-inset-left));
    display: grid;
    gap: 0.2rem;
    padding: 0.45rem 0.6rem;
    border: 1px solid #e6cf9a88;
    border-radius: 0.3rem;
    background: #1f2b2ae8;
    color: #f6e6bc;
    font-size: 0.75rem;
    pointer-events: none;
  }
  .vital {
    display: grid;
    grid-template-columns: 3.6rem 6rem 2.6rem;
    align-items: center;
    gap: 0.4rem;
  }
  meter {
    width: 100%;
    height: 0.6rem;
  }
  .value {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .conditions {
    margin: 0.1rem 0 0;
    color: #f2b66d;
    text-transform: capitalize;
  }
</style>
