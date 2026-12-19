<script lang="ts">
  import { tick } from 'svelte';
  import { ITEM_CATALOG } from '../game/inventory/catalog';
  import { kilograms } from '../game/inventory/rules';
  import type { InventorySnapshot, ItemId, InventoryResult } from '../game/inventory/types';
  import type { ActorStatsSnapshot } from '../game/stats/actorStats';
  import { ITEM_EFFECTS } from '../game/stats/itemEffects';
  import { SKILL_IDS, SKILL_NAMES } from '../game/stats/skills';
  import ItemIcon from './ItemIcon.svelte';
  let {
    open,
    inventory,
    onClose,
    onDrop,
    onUse,
    dropsEnabled,
    stats
  }: {
    open: boolean;
    inventory: InventorySnapshot;
    onClose: () => void;
    onDrop: (id: ItemId, quantity: number) => InventoryResult;
    onUse: (id: ItemId) => InventoryResult;
    dropsEnabled: boolean;
    stats: ActorStatsSnapshot;
  } = $props();
  const ERRORS: Partial<Record<string, string>> = {
    'no-effect': 'That would have no effect right now.',
    unusable: 'That item cannot be used.'
  };
  let dialog: globalThis.HTMLDialogElement;
  let selected = $state<ItemId | null>(null);
  let quantity = $state(1);
  let error = $state('');
  let prior: HTMLElement | null = null;
  $effect(() => {
    if (open) {
      prior = document.activeElement as HTMLElement;
      void tick().then(() => dialog?.showModal());
    } else if (dialog?.open) {
      dialog.close();
      prior?.focus();
    }
  });
  const choose = (id: ItemId) => {
    selected = id;
    quantity = 1;
    error = '';
  };
  const close = () => onClose();
  const stack = () => inventory.stacks.find((s) => s.id === selected);
</script>

<dialog
  bind:this={dialog}
  class="inventory-dialog"
  aria-label="Inventory"
  onclose={close}
  onclick={(event) => {
    if (event.target === dialog) close();
  }}
>
  <div class="inventory-panel">
    <header>
      <h2>Inventory</h2>
      <span>{kilograms(inventory.weightGrams)} / {kilograms(inventory.capacityGrams)}</span><button
        type="button"
        aria-label="Close inventory"
        onclick={close}>×</button
      >
    </header>
    <div class="inventory-grid" aria-label="Carried items">
      {#each inventory.stacks as item (item.id)}<button
          type="button"
          aria-label={`${ITEM_CATALOG[item.id].name}, quantity ${item.quantity}`}
          class:selected={selected === item.id}
          onclick={() => choose(item.id)}
          ><ItemIcon id={item.id} /><span>{item.quantity}</span></button
        >{/each}
    </div>
    <section class="character-sheet" aria-label="Character">
      <dl>
        <div>
          <dt>Might</dt>
          <dd>{stats.attributes.might}</dd>
        </div>
        <div>
          <dt>Agility</dt>
          <dd>{stats.attributes.agility}</dd>
        </div>
        <div>
          <dt>Wits</dt>
          <dd>{stats.attributes.wits}</dd>
        </div>
        <div>
          <dt>Grit</dt>
          <dd>{stats.attributes.grit}</dd>
        </div>
      </dl>
      <p>
        HP {stats.vitals.hp}/{stats.derived.maxHp} · ATK {stats.derived.attack} · MP {stats.derived
          .maxMp} · Stamina {Math.floor(stats.vitals.stamina)}/{stats.derived.maxStamina} · Food {stats
          .vitals.satiety}/{stats.vitals.satietyMax} · Load {stats.load.tier}
      </p>
      <ul class="skills" aria-label="Skills">
        {#each SKILL_IDS as skill (skill)}{@const progress = stats.skills[skill]}
          <li data-testid={`skill-${skill}`}>
            {SKILL_NAMES[skill]}
            {progress.level}
            <span class="skill-xp"
              >{progress.nextLevelXp === null
                ? 'max'
                : `${progress.xp}/${progress.nextLevelXp} XP`}</span
            >
          </li>
        {/each}
      </ul>
    </section>
    {#if selected && stack()}{@const current = stack()!}
      <section class="item-details">
        <h3>{ITEM_CATALOG[selected].name}</h3>
        <p>{ITEM_CATALOG[selected].description}</p>
        <p>
          {kilograms(ITEM_CATALOG[selected].weightGrams)} each · {kilograms(
            ITEM_CATALOG[selected].weightGrams * current.quantity
          )} stack
        </p>
        <div>
          <label
            >Quantity <input
              aria-label="Drop quantity"
              type="number"
              min="1"
              max={current.quantity}
              bind:value={quantity}
            /></label
          ><button type="button" onclick={() => (quantity = 1)}>One</button><button
            type="button"
            onclick={() => (quantity = current.quantity)}>All</button
          ><button
            type="button"
            disabled={!dropsEnabled}
            onclick={() => {
              const value = Number(quantity);
              if (!Number.isInteger(value) || value < 1 || value > current.quantity)
                error = 'Enter a whole quantity available in this stack.';
              else {
                const result = onDrop(selected!, value);
                error = result.ok ? '' : result.error.replace('-', ' ');
              }
            }}>Drop</button
          >
          {#if ITEM_EFFECTS[selected]}<button
              type="button"
              disabled={!dropsEnabled}
              onclick={() => {
                const result = onUse(selected!);
                error = result.ok ? '' : (ERRORS[result.error] ?? result.error.replace('-', ' '));
              }}>{ITEM_EFFECTS[selected]!.verb}</button
            >{/if}
          {#if error}<p role="alert">{error}</p>{/if}
        </div>
      </section>
    {:else}<p class="item-details">Select an item to inspect it.</p>{/if}
  </div>
</dialog>
