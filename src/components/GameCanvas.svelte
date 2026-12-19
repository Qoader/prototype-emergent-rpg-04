<script lang="ts">
  import { onMount } from 'svelte';
  import { createGameSession } from '../game/gameSession';
  import { createGameRuntime } from '../game/gameRuntime';
  import BattleScreen from './BattleScreen.svelte';
  import GameMenu from './GameMenu.svelte';
  import InventoryDialog from './InventoryDialog.svelte';
  import SearchDialog from './SearchDialog.svelte';
  import VitalsHud from './VitalsHud.svelte';

  let host: HTMLElement;
  let status = '';
  let placeName = '';
  const session = createGameSession(window.location.search);
  const { map, tileStore, controller } = session;
  let snapshot = controller.getSnapshot();
  $: mode = snapshot.mode;
  let inventoryOpen = false;
  let playerScreen = { x: 0, y: 0, width: 0, height: 0 };
  $: menuPosition = {
    left: Math.max(8, Math.min(playerScreen.x + 16, playerScreen.width - 176)),
    top: Math.max(8, Math.min(playerScreen.y - 72, playerScreen.height - 96))
  };
  const openInventory = () => {
    if (controller.openInventory()) inventoryOpen = true;
  };
  const closeInventory = () => {
    inventoryOpen = false;
    controller.closeInventory();
  };
  $: if (mode !== 'exploration' && inventoryOpen) closeInventory();

  onMount(() => {
    const unsubscribe = controller.subscribe((next) => {
      snapshot = next;
    });
    const runtime = createGameRuntime({
      host,
      map,
      controller,
      tileStore,
      onLocation: (label) => {
        placeName = label;
      },
      onPlayerScreenPosition: (position) => {
        playerScreen = position;
      },
      onError: () => {
        status = 'Unable to load the map renderer. Please reload the page.';
      }
    });
    return () => {
      unsubscribe();
      runtime.destroy();
      session.dispose();
    };
  });
</script>

<section class="game" bind:this={host} aria-label="Emergent RPG map">
  <i
    class="player-screen-anchor"
    data-testid="player-screen-anchor"
    aria-hidden="true"
    style:left={`${playerScreen.x}px`}
    style:top={`${playerScreen.y}px`}
  ></i>
  {#if mode === 'exploration'}<GameMenu onInventory={openInventory} /><VitalsHud
      stats={snapshot.player}
    />{/if}
  <InventoryDialog
    open={inventoryOpen && mode === 'exploration'}
    inventory={snapshot.inventory}
    dropsEnabled={inventoryOpen && !controller.movement.route.length}
    onClose={closeInventory}
    stats={snapshot.player}
    onDrop={(id, quantity) => controller.dropItem(id, quantity)}
    onUse={(id) => controller.useItem(id)}
  />
  <SearchDialog
    interaction={snapshot.interaction}
    {menuPosition}
    onSearch={controller.startSearch}
    onClose={controller.closeInteraction}
    onTake={controller.takeFoundItem}
  />
  {#if mode !== 'exploration'}<BattleScreen
      battle={snapshot.battle}
      battleBusy={snapshot.battleBusy}
      battleNotice={snapshot.battleNotice}
      dispatch={controller.dispatchBattle}
      continueFromResult={controller.continueFromResult}
    />{/if}
  {#if status}
    <p class="status" data-testid="player-status" aria-live="polite">{status}</p>
  {/if}
  {#if placeName}
    <p class="place" data-testid="location-overlay" aria-live="polite">{placeName}</p>
  {/if}
</section>
