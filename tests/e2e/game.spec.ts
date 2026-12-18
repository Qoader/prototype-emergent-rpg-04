import { test, expect } from '@playwright/test';

test('loads and accepts a destination input', async ({ page }, testInfo) => {
  await page.goto('/?inventory-fixture');
  await expect(page.getByTestId('game-canvas')).toBeVisible();
  await expect(page.getByTestId('player-status')).toHaveCount(0);
  const canvas = page.getByTestId('game-canvas');
  if (testInfo.project.use.hasTouch) {
    await canvas.tap({ position: { x: 250, y: 400 } });
  } else {
    await canvas.click({ position: { x: 250, y: 400 } });
  }
  await expect(page.getByTestId('player-status')).toHaveCount(0);
});

test('opens inventory from the menu and validates a drop quantity', async ({ page }) => {
  await page.goto('/?inventory-fixture');
  await page.getByRole('button', { name: 'Game menu' }).click();
  await page.getByRole('button', { name: 'Inventory' }).click();
  await expect(page.getByRole('dialog', { name: 'Inventory' })).toBeVisible();
  await page.getByRole('button', { name: 'Ration, quantity 4' }).click();
  const quantity = page.getByLabel('Drop quantity');
  await quantity.fill('99');
  await page.getByRole('button', { name: 'Drop' }).click();
  await expect(page.getByRole('alert')).toContainText('whole quantity');
  await quantity.fill('1');
  await page.getByRole('button', { name: 'Drop' }).click();
  await expect(page.getByRole('button', { name: 'Ration, quantity 3' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Inventory' })).toContainText('3.8 kg / 30 kg');
  await page.getByRole('button', { name: 'Close inventory' }).click();
  await expect(page.getByRole('dialog', { name: 'Inventory' })).not.toBeVisible();
});

test('search fixture drops, discovers, and picks up a deterministic ground item', async ({
  page
}) => {
  await page.goto('/?search-fixture');
  const canvas = page.getByTestId('game-canvas');
  await expect(canvas).toBeVisible();
  await page.getByRole('button', { name: 'Game menu' }).click();
  await page.getByRole('button', { name: 'Inventory' }).click();
  await page.getByRole('button', { name: 'Ration, quantity 4' }).click();
  await page.getByLabel('Drop quantity').fill('1');
  await page.getByRole('button', { name: 'Drop' }).click();
  await page.getByRole('button', { name: 'Close inventory' }).click();
  const box = await canvas.boundingBox();
  const player = await page.getByTestId('player-screen-anchor').boundingBox();
  if (!box || !player) throw new Error('missing map or player bounds');
  await canvas.click({ position: { x: player.x - box.x, y: player.y - box.y } });
  await expect(page.getByTestId('tile-actions-menu')).toBeVisible();
  await page.getByRole('menuitem', { name: 'Search' }).click();
  // The fixture advances exactly five active simulation seconds; production
  // search remains wall-clock/ticker driven and random.
  await page.evaluate(() =>
    (window as typeof window & { __advanceSearchFixture: () => void }).__advanceSearchFixture()
  );
  const results = page.getByRole('dialog', { name: 'Tile actions' });
  await expect(results).toContainText('Ration × 1');
  await results.getByRole('button', { name: 'Take all' }).click();
  await expect(results).toContainText('No discovered items remaining.');
  await results.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Game menu' }).click();
  await page.getByRole('button', { name: 'Inventory' }).click();
  await expect(page.getByRole('button', { name: 'Ration, quantity 4' })).toBeVisible();
});

test.describe('deterministic tactical battle fixture', () => {
  test('keeps the rendered battlefield visible beneath ready interaction overlays', async ({
    page
  }) => {
    await page.goto('/?battle-fixture');
    const board = page.locator('.battle-board');
    await expect(board).toHaveClass(/ready/, { timeout: 8000 });
    const canvas = board.locator('.battle-art canvas');
    await expect(canvas).toBeVisible();
    const metrics = await board.evaluate((element) => {
      const boardBox = element.getBoundingClientRect();
      const art = element.querySelector('.battle-art')!;
      const artBox = art.getBoundingClientRect();
      const cell = element.querySelector('.grid button')!;
      const canvas = art.querySelector('canvas')!;
      const grid = element.querySelector('.grid')!;
      const gridBox = grid.getBoundingClientRect();
      const cellBox = cell.getBoundingClientRect();
      const transform = new DOMMatrixReadOnly(
        getComputedStyle(element.querySelector('.board-content')!).transform
      );
      return {
        boardWidth: boardBox.width,
        boardHeight: boardBox.height,
        artWidth: artBox.width,
        artHeight: artBox.height,
        gridOffsetX: gridBox.left - artBox.left,
        gridOffsetY: gridBox.top - artBox.top,
        cellWidth: cellBox.width,
        cellHeight: cellBox.height,
        cellBackground: getComputedStyle(cell).backgroundColor,
        cellBorder: getComputedStyle(cell).borderColor,
        cellOutline: getComputedStyle(cell).outlineStyle,
        cellBoxShadow: getComputedStyle(cell).boxShadow,
        gridZ: getComputedStyle(element.querySelector('.grid')!).zIndex,
        artZ: getComputedStyle(art).zIndex,
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
        canvasCssWidth: canvas.getBoundingClientRect().width,
        canvasCssHeight: canvas.getBoundingClientRect().height,
        transform: { a: transform.a, d: transform.d, x: transform.m41, y: transform.m42 }
      };
    });
    expect(metrics.artWidth).toBe(496);
    expect(metrics.artHeight).toBe(496);
    expect(metrics.gridOffsetX).toBe(8);
    expect(metrics.gridOffsetY).toBe(8);
    expect(metrics.cellWidth).toBe(48);
    expect(metrics.cellHeight).toBe(48);
    expect(metrics.cellBackground).toContain('0)');
    expect(metrics.cellBorder).toContain('0)');
    expect(metrics.cellOutline).toBe('none');
    expect(metrics.cellBoxShadow).toBe('none');
    expect(Number(metrics.gridZ)).toBeGreaterThan(Number(metrics.artZ));
    expect(metrics.canvasWidth).toBe(496);
    expect(metrics.canvasHeight).toBe(496);
    expect(metrics.canvasCssWidth).toBe(496);
    expect(metrics.canvasCssHeight).toBe(496);
    expect(metrics.transform.a).toBe(1);
    expect(metrics.transform.d).toBe(1);
    expect(Number.isInteger(metrics.transform.x)).toBe(true);
    expect(Number.isInteger(metrics.transform.y)).toBe(true);
  });

  test('centers the padded surface on combatants and reveals an edge focus target', async ({
    page
  }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/?battle-fixture-solo');
    const board = page.locator('.battle-board');
    await expect(board).toHaveClass(/ready/, { timeout: 8000 });

    const player = page.getByRole('gridcell', { name: '2, 4, player' });
    await player.focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(page.locator(':focus')).toHaveAttribute('aria-label', '0, 0');

    const edge = await board.evaluate((element) => {
      const viewport = element as HTMLElement;
      const transform = new DOMMatrixReadOnly(
        getComputedStyle(element.querySelector('.board-content')!).transform
      );
      const visible = { left: -transform.m41, top: -transform.m42 };
      return {
        camera: { x: transform.m41, y: transform.m42 },
        viewport: { width: viewport.clientWidth, height: viewport.clientHeight },
        visible,
        // Cell (0, 0) plus its 8px drawing allowance is [0, 64] on each axis.
        targetVisible:
          visible.left <= 0 &&
          visible.left + viewport.clientWidth >= 64 &&
          visible.top <= 0 &&
          visible.top + viewport.clientHeight >= 64
      };
    });
    expect(Number.isInteger(edge.camera.x)).toBe(true);
    expect(Number.isInteger(edge.camera.y)).toBe(true);
    expect(edge.targetVisible).toBe(true);

    await page.getByRole('button', { name: 'Center' }).click();
    const centered = await board.evaluate((element) => {
      const viewport = element as HTMLElement;
      const transform = new DOMMatrixReadOnly(
        getComputedStyle(element.querySelector('.board-content')!).transform
      );
      const positions = [
        ...element.querySelectorAll('.grid button.player, .grid button.goblin')
      ].map((button) => {
        const [col, row] = (button.getAttribute('aria-label') ?? '').split(', ');
        return { col: Number(col), row: Number(row) };
      });
      const left = Math.min(...positions.map((position) => position.col));
      const right = Math.max(...positions.map((position) => position.col + 1));
      const top = Math.min(...positions.map((position) => position.row));
      const bottom = Math.max(...positions.map((position) => position.row + 1));
      const clamp = (requested: number, viewportExtent: number, surfaceExtent: number) =>
        viewportExtent >= surfaceExtent
          ? Math.round((viewportExtent - surfaceExtent) / 2)
          : Math.max(viewportExtent - surfaceExtent, Math.min(0, Math.round(requested)));
      return {
        camera: { x: transform.m41, y: transform.m42 },
        expected: {
          x: clamp(
            viewport.clientWidth / 2 - (8 + ((left + right) / 2) * 48),
            viewport.clientWidth,
            496
          ),
          y: clamp(
            viewport.clientHeight / 2 - (8 + ((top + bottom) / 2) * 48),
            viewport.clientHeight,
            496
          )
        }
      };
    });
    expect(centered.camera).toEqual(centered.expected);
  });

  test('renders a reactive battle and supports keyboard movement', async ({ page }) => {
    await page.goto('/?battle-fixture');
    await expect(page.getByRole('region', { name: 'Tactical battle' })).toBeVisible({
      timeout: 8000
    });
    await expect(page.getByText(/Player HP/)).toBeVisible();
    const cell = page.getByRole('gridcell', { name: '2, 4, player' });
    await expect(cell).toHaveAttribute('tabindex', '0');
    await cell.focus();
    await page.keyboard.press('ArrowUp');
    await expect(page.locator(':focus')).toHaveAttribute('aria-label', '2, 3');
    await page.keyboard.press('Enter');
    await expect(page.getByText(/MP 2/)).toBeVisible();
  });
  test('derives all legal target cells, clears them while inactive, and exposes keyboard focus only', async ({
    page
  }) => {
    await page.goto('/?battle-fixture-solo');
    const board = page.locator('.battle-board');
    await expect(board).toHaveClass(/ready/, { timeout: 8000 });
    // Player begins at 2,4 with 3 MP. These are every in-bounds, unoccupied
    // Manhattan destination at distance 1..3; the goblin at 6,4 is not reachable.
    const movementLabels = await page
      .locator('[role="gridcell"].reachable')
      .evaluateAll((cells) =>
        cells.map((cell) => cell.getAttribute('aria-label')?.split(', ').slice(0, 2).join(','))
      );
    expect(movementLabels.sort()).toEqual(
      [
        '0,3',
        '0,4',
        '0,5',
        '1,2',
        '1,3',
        '1,4',
        '1,5',
        '1,6',
        '2,1',
        '2,2',
        '2,3',
        '2,5',
        '2,6',
        '2,7',
        '3,2',
        '3,3',
        '3,4',
        '3,5',
        '3,6',
        '4,3',
        '4,4',
        '4,5',
        '5,4'
      ].sort()
    );
    await expect(page.locator('[role="gridcell"].attackable')).toHaveCount(0);

    const player = page.getByRole('gridcell', { name: '2, 4, player' });
    await player.focus();
    await expect(player).toHaveClass(/focused/);
    await expect(page.locator('[role="gridcell"].preview')).toHaveCount(0);
    await page.getByRole('button', { name: 'Center' }).focus();
    await expect(page.locator('[role="gridcell"].focused')).toHaveCount(0);

    await page.getByRole('button', { name: 'End Turn' }).click();
    await expect(page.locator('[role="gridcell"].reachable')).toHaveCount(0);
    await expect(page.locator('[role="gridcell"].attackable')).toHaveCount(0);
  });
  test('supports narrow layout', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/?battle-fixture');
    await expect(page.getByRole('region', { name: 'Tactical battle' })).toBeVisible({
      timeout: 8000
    });
    await expect(page.locator('.battle')).toHaveCSS('overflow', 'hidden');
  });
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 844, height: 390 }
  ]) {
    test(`keeps battle chrome inside ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto('/?battle-fixture-solo');
      await expect(page.getByRole('region', { name: 'Tactical battle' })).toBeVisible({
        timeout: 8000
      });
      const boxes = await page.evaluate(() =>
        [...document.querySelectorAll('.battle-header, .log, .controls button')].map((el) => {
          const r = el.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        })
      );
      expect(boxes.length).toBeGreaterThanOrEqual(3);
      for (const box of boxes) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.top).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(viewport.width);
        expect(box.bottom).toBeLessThanOrEqual(viewport.height);
      }
      const overlap = await page.evaluate(() => {
        const board = document.querySelector('.battle-board')!.getBoundingClientRect();
        return [...document.querySelectorAll('.log, .controls')].some((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.left < board.right &&
            r.right > board.left &&
            r.top < board.bottom &&
            r.bottom > board.top
          );
        });
      });
      expect(overlap).toBe(false);
    });
  }
  test('renders one atomic latest-action notice', async ({ page }) => {
    await page.goto('/?battle-fixture-solo');
    await expect(page.locator('[role="status"]')).toHaveCount(1);
    await expect(page.locator('.log')).toContainText('Battle begins');
    await page.getByRole('gridcell', { name: '5, 4' }).click();
    await expect(page.locator('.log')).toContainText('cost 3 MP');
    await expect(page.getByRole('button', { name: 'Attack' })).toBeEnabled({ timeout: 5000 });
    await page.getByRole('button', { name: 'Attack' }).click();
    await expect(page.locator('.log')).toContainText('damage');
  });
  test('completes the click-to-ready movement state sequence', async ({ page }) => {
    await page.clock.install();
    await page.goto('/?battle-fixture-solo');
    await expect(page.getByRole('region', { name: 'Tactical battle' })).toBeVisible({
      timeout: 8000
    });
    const attack = page.getByRole('button', { name: 'Attack' });
    const endTurn = page.getByRole('button', { name: 'End Turn' });
    await expect(page.locator('.stats span').first()).toContainText('AP 1 · MP 3');
    await page.getByRole('gridcell', { name: '5, 4' }).click();
    await Promise.all([
      expect(page.getByRole('grid')).toHaveAttribute('aria-busy', 'true'),
      expect(attack).toBeDisabled(),
      expect(endTurn).toBeDisabled()
    ]);
    await expect(page.locator('.stats span').first()).toContainText('AP 1 · MP 0');
    await page.clock.runFor(600);
    await expect(page.getByRole('grid')).toHaveAttribute('aria-busy', 'false');
    await expect(attack).toBeEnabled();
    await expect(page.locator('.stats span').first()).toContainText('AP 1 · MP 0');
  });
  test('suppresses drag release activation while moving the camera', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/?battle-fixture-solo');
    await expect(page.getByRole('region', { name: 'Tactical battle' })).toBeVisible({
      timeout: 8000
    });
    const board = page.locator('.battle-board');
    const boardContent = page.locator('.board-content');
    const beforeStyle = await boardContent.getAttribute('style');
    const beforeStats = await page.locator('.stats').innerText();
    const beforeLog = await page.locator('.log').innerText();
    const bounds = await board.boundingBox();
    expect(bounds).not.toBeNull();
    const x = bounds!.x + bounds!.width / 2;
    const y = bounds!.y + bounds!.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 48, y - 24);
    await page.mouse.up();
    await expect(boardContent).not.toHaveAttribute('style', beforeStyle!);
    expect(await page.locator('.stats').innerText()).toBe(beforeStats);
    expect(await page.locator('.log').innerText()).toBe(beforeLog);
  });
  test('keeps a single touch drag active across multiple moves and capture transfer', async ({
    page
  }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/?battle-fixture-solo');
    await expect(page.getByRole('region', { name: 'Tactical battle' })).toBeVisible({
      timeout: 8000
    });

    const result = await page.locator('.battle-board').evaluate(async (board) => {
      const viewport = board as HTMLElement;
      const cell = (board.querySelector('.grid button.reachable') ??
        board.querySelector('.grid button')) as HTMLButtonElement;
      // DOM-dispatched pointer events do not create a browser pointer, so stub
      // capture methods while exercising the component's event lifecycle.
      viewport.setPointerCapture = () => undefined;
      viewport.hasPointerCapture = () => false;
      const position = () => {
        const transform = new DOMMatrixReadOnly(
          getComputedStyle(board.querySelector('.board-content')!).transform
        );
        return { x: transform.m41, y: transform.m42 };
      };
      const emit = (target: Element, type: string, init: PointerEventInit) => {
        const event = new PointerEvent(type, { bubbles: true, ...init });
        if (init.isPrimary) Object.defineProperty(event, 'isPrimary', { value: true });
        target.dispatchEvent(event);
      };
      const render = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const base = { pointerId: 41, pointerType: 'touch', isPrimary: true, button: 0 };
      const probe = new PointerEvent('pointerdown', { bubbles: true, ...base });
      const eventProps = {
        pointerId: probe.pointerId,
        button: probe.button,
        isPrimary: probe.isPrimary,
        pointerType: probe.pointerType
      };
      const box = viewport.getBoundingClientRect();
      const start = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
      emit(cell, 'pointerdown', { ...base, ...start });
      const initial = position();
      emit(viewport, 'pointermove', {
        ...base,
        clientX: start.clientX - 2,
        clientY: start.clientY - 2
      });
      await render();
      const belowThreshold = position();
      emit(viewport, 'pointermove', {
        ...base,
        clientX: start.clientX - 24,
        clientY: start.clientY - 18
      });
      await render();
      const afterFirstMove = position();
      // This models the tile's implicit capture being replaced by viewport
      // capture. The bubbling event must not terminate the active gesture.
      emit(board.querySelector('.grid button')!, 'lostpointercapture', { ...base });
      // After capture transfer, the browser retargets subsequent movement to
      // the viewport that owns capture.
      emit(viewport, 'pointermove', {
        ...base,
        clientX: start.clientX - 72,
        clientY: start.clientY - 44
      });
      await render();
      const afterSecondMove = position();
      // Once the viewport itself loses capture, the gesture must terminate;
      // later moves for that pointer must not move the camera.
      emit(viewport, 'lostpointercapture', { ...base });
      emit(viewport, 'pointermove', {
        ...base,
        clientX: start.clientX - 104,
        clientY: start.clientY - 64
      });
      await render();
      const afterViewportLoss = position();
      emit(viewport, 'pointerup', {
        ...base,
        clientX: start.clientX - 72,
        clientY: start.clientY - 44
      });
      const beforeStats = document.querySelector('.stats')?.textContent;
      const beforeLog = document.querySelector('.log')?.textContent;
      emit(cell, 'click', {});
      return {
        initial,
        belowThreshold,
        afterFirstMove,
        afterSecondMove,
        afterViewportLoss,
        beforeStats,
        beforeLog,
        afterClickStats: document.querySelector('.stats')?.textContent,
        afterClickLog: document.querySelector('.log')?.textContent,
        eventProps
      };
    });

    expect(result.belowThreshold).toEqual(result.initial);
    expect(result.afterFirstMove, JSON.stringify(result)).not.toEqual(result.belowThreshold);
    expect(result.afterSecondMove.x).not.toBe(result.afterFirstMove.x);
    expect(result.afterSecondMove.y).not.toBe(result.afterFirstMove.y);
    expect(result.afterViewportLoss).toEqual(result.afterSecondMove);
    expect(result.afterClickStats).toBe(result.beforeStats);
    expect(result.afterClickLog).toBe(result.beforeLog);
  });
  test('wins through real movement and attack controls, then continues', async ({ page }) => {
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => pageErrors.push(error));
    await page.goto('/?battle-fixture-solo');
    await expect(page.getByRole('region', { name: 'Tactical battle' })).toBeVisible({
      timeout: 8000
    });
    const target = page.getByRole('gridcell', { name: '5, 4' });
    await expect(target).toHaveClass(/reachable/);
    await target.click();
    await expect(page.getByRole('button', { name: 'Attack' })).toBeEnabled({ timeout: 5000 });
    await page.getByRole('button', { name: 'Attack' }).click();
    await expect(page.getByRole('button', { name: 'Attack' })).toBeEnabled({ timeout: 5000 });
    await page.getByRole('button', { name: 'Attack' }).click();
    await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('region', { name: 'Tactical battle' })).toHaveCount(0);
    await expect(page.locator('canvas')).toHaveCount(1);
    const gameCanvas = page.getByTestId('game-canvas');
    await expect(gameCanvas).toBeVisible();
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    );
    const bounds = await gameCanvas.boundingBox();
    expect(bounds?.width ?? 0).toBeGreaterThan(0);
    expect(bounds?.height ?? 0).toBeGreaterThan(0);
    expect(pageErrors).toEqual([]);
  });
  test('returns to the map and completes a second encounter', async ({ page }) => {
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => pageErrors.push(error));
    // NPCs freeze from a battle's end until Continue, and goblins sharing the
    // player's tile join the first battle, so later encounters are started
    // explicitly with goblins that wait elsewhere on the map.
    await page.goto('/?battle-fixture-solo');
    const startEncounter = (index: number) =>
      page.evaluate(
        (goblin) =>
          (
            window as typeof globalThis & { __startFixtureEncounter?: (index: number) => void }
          ).__startFixtureEncounter?.(goblin),
        index
      );
    const winEncounter = async () => {
      await expect(page.getByRole('region', { name: 'Tactical battle' })).toBeVisible({
        timeout: 8000
      });
      await expect(page.getByRole('button', { name: 'End Turn' })).toBeEnabled({ timeout: 5000 });
      const targetCell = page.getByRole('gridcell', { name: '5, 4' });
      await expect(targetCell).toHaveClass(/reachable/);
      await targetCell.click();
      await expect(page.getByRole('button', { name: 'Attack' })).toBeEnabled({ timeout: 5000 });
      await page.getByRole('button', { name: 'Attack' }).click();
      await expect(page.getByRole('button', { name: 'End Turn' })).toBeEnabled({ timeout: 5000 });
      await page.getByRole('button', { name: 'End Turn' }).click();
      const attackable = page.locator('[role="gridcell"].attackable');
      await expect(attackable).toHaveCount(1, { timeout: 10000 });
      await expect(page.getByRole('button', { name: 'Attack' })).toBeEnabled({ timeout: 5000 });
      await page.getByRole('button', { name: 'Attack' }).click();
      await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();
      await page.getByRole('button', { name: 'Continue' }).click();
      await expect(page.getByTestId('game-canvas')).toBeVisible();
    };
    await winEncounter();
    await expect(page.getByRole('region', { name: 'Tactical battle' })).toHaveCount(0);
    await startEncounter(1);
    await winEncounter();
    await expect(page.getByRole('region', { name: 'Tactical battle' })).toHaveCount(0);
    await startEncounter(2);
    await expect(page.getByRole('region', { name: 'Tactical battle' })).toBeVisible({
      timeout: 3000
    });
    await expect(page.locator('.battle-art canvas')).toHaveCount(1);
    await expect(page.locator('[data-testid="game-canvas"]')).toHaveCount(1);
    expect(pageErrors).toEqual([]);
  });
  test('keeps real battle controls progressing when an adventurer reinforces', async ({ page }) => {
    test.setTimeout(60000);
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => pageErrors.push(error));
    await page.goto('/?battle-fixture-reinforcement');
    const battle = page.getByRole('region', { name: 'Tactical battle' });
    const endTurn = battle.getByRole('button', { name: 'End Turn', exact: true });
    await expect(battle).toBeVisible({ timeout: 8000 });
    await expect(endTurn).toBeEnabled({ timeout: 5000 });

    // This boundary admits the walking adventurer ally and the other goblins
    // from the battle tile before the AI receives its turn.
    await endTurn.click();
    await expect(battle.getByRole('list', { name: 'Turn order' })).toContainText('Adventurer');
    await expect(endTurn).toBeEnabled({ timeout: 10000 });

    const movementLabel = await battle
      .locator('[role="gridcell"].reachable')
      .evaluateAll((cells) => {
        const points = (elements: Element[]) =>
          elements.map((cell) => {
            const [col, row] = cell.getAttribute('aria-label')!.split(', ').map(Number);
            return { col: col!, row: row! };
          });
        const goblins = points([...document.querySelectorAll('.grid button.goblin')]);
        return points(cells).find((cell) =>
          goblins.some(
            (goblin) => Math.abs(cell.col - goblin.col) + Math.abs(cell.row - goblin.row) === 1
          )
        );
      });
    expect(movementLabel).toBeDefined();
    await battle
      .getByRole('gridcell', { name: `${movementLabel!.col}, ${movementLabel!.row}` })
      .click();
    await expect(battle.getByRole('grid')).toHaveAttribute('aria-busy', 'false', { timeout: 5000 });
    const attackable = battle.locator('[role="gridcell"].attackable').first();
    await expect(attackable).toBeVisible({ timeout: 5000 });
    await attackable.click();
    await expect(endTurn).toBeEnabled({ timeout: 5000 });
    await endTurn.click();
    await expect(endTurn).toBeEnabled({ timeout: 10000 });
    expect(pageErrors).toEqual([]);
  });
  test('survives repeated encounters in the generated world', async ({ page }) => {
    test.setTimeout(60000);
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => pageErrors.push(error));
    await page.goto('/?battle-stability', { waitUntil: 'domcontentloaded', timeout: 60000 });
    const canvas = page.getByTestId('game-canvas');
    const winEncounter = async (expectStart = true) => {
      if (expectStart)
        await expect(page.getByRole('region', { name: 'Tactical battle' })).toBeVisible({
          timeout: 10000
        });
      await expect(page.getByRole('button', { name: 'End Turn' })).toBeEnabled({ timeout: 5000 });
      const initialTarget = page.getByRole('gridcell', { name: '4, 4' });
      await expect(initialTarget).toHaveClass(/reachable/);
      await initialTarget.click();
      await expect(page.getByRole('button', { name: 'Attack' })).toBeEnabled({ timeout: 5000 });
      await page.getByRole('button', { name: 'Attack' }).click();
      await expect(page.getByRole('button', { name: 'Attack' })).toBeEnabled({ timeout: 5000 });
      await page.getByRole('button', { name: 'Attack' }).click();
      await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();
      await page.getByRole('button', { name: 'Continue' }).click();
      await expect(canvas).toBeVisible();
      await expect(page.locator('canvas')).toHaveCount(1);
    };
    await winEncounter();
    await expect(page.getByRole('region', { name: 'Tactical battle' })).toHaveCount(0);
    await expect(canvas).toBeVisible();
    await page.evaluate(() =>
      (
        window as typeof globalThis & { __startBattleStabilityEncounter?: (index: number) => void }
      ).__startBattleStabilityEncounter?.(1)
    );
    await winEncounter(false);
    await expect(page.getByRole('region', { name: 'Tactical battle' })).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });
  test('loses through real turns and respawns at settlement', async ({ page }) => {
    test.setTimeout(60000);
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => pageErrors.push(error));
    await page.goto('/?battle-fixture-defeat');
    const battle = page.getByRole('region', { name: 'Tactical battle' });
    await expect(battle).toBeVisible({ timeout: 8000 });
    await expect(page.getByTestId('location-overlay')).toHaveCount(0);

    type BattleDecision = 'player-ready' | 'result-ready' | 'waiting';
    const observeDecision = async (): Promise<BattleDecision> =>
      battle.locator('button').evaluateAll((buttons) => {
        const isReady = (name: string) =>
          [...buttons].some(
            (button) =>
              button.textContent?.trim() === name &&
              !button.hasAttribute('disabled') &&
              (button as HTMLButtonElement).offsetParent !== null
          );
        if (isReady('Continue')) return 'result-ready';
        if (isReady('End Turn')) return 'player-ready';
        return 'waiting';
      });
    const waitForBattleDecision = async (): Promise<Exclude<BattleDecision, 'waiting'>> => {
      let observation: BattleDecision = 'waiting';
      await expect
        .poll(
          async () => {
            observation = await observeDecision();
            return observation !== 'waiting';
          },
          { timeout: 5000, intervals: [50, 100, 250] }
        )
        .toBe(true);
      expect(observation).toMatch(/player-ready|result-ready/);
      return observation as Exclude<BattleDecision, 'waiting'>;
    };

    let decision: Exclude<BattleDecision, 'waiting'> = 'player-ready';
    let turnsSubmitted = 0;
    for (; turnsSubmitted < 8; turnsSubmitted += 1) {
      decision = await waitForBattleDecision();
      if (decision === 'result-ready') break;
      await battle.getByRole('button', { name: 'End Turn', exact: true }).click();
    }
    if (decision !== 'result-ready') decision = await waitForBattleDecision();
    expect(decision).toBe('result-ready');
    await expect(page.getByRole('heading', { name: 'Defeat', exact: true })).toBeVisible();
    await expect(page.getByText(/Player HP 0\/12/)).toBeVisible();
    await expect(battle.getByRole('button', { name: 'End Turn', exact: true })).toHaveCount(0);
    const continueButton = battle.getByRole('button', { name: 'Continue', exact: true });
    await expect(continueButton).toBeEnabled();
    await continueButton.click();
    await expect(page.getByTestId('location-overlay')).toHaveText('Fixture Settlement · village');
    await expect(battle).toHaveCount(0);
    const canvas = page.getByTestId('game-canvas');
    await expect(canvas).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(1);
    const bounds = await canvas.boundingBox();
    expect(bounds?.width ?? 0).toBeGreaterThan(0);
    expect(bounds?.height ?? 0).toBeGreaterThan(0);
    expect(pageErrors).toEqual([]);
  });
  test('supports touch cell interaction and repeated cleanup', async ({ page }, testInfo) => {
    test.skip(!testInfo.project.use.hasTouch, 'tap requires a touch project');
    await page.goto('/?battle-fixture');
    const cell = page.getByRole('gridcell', { name: '5, 4' });
    await expect(cell).toBeVisible({ timeout: 8000 });
    await cell.tap();
    await expect(page.getByRole('button', { name: 'Attack' })).toBeEnabled({ timeout: 5000 });
    await page.getByRole('button', { name: 'Attack' }).tap();
    await expect(page.getByRole('button', { name: 'Attack' })).toBeEnabled({ timeout: 5000 });
    await page.getByRole('button', { name: 'Attack' }).tap();
    await page.getByRole('button', { name: 'Continue' }).tap();
    await expect(page.getByRole('region', { name: 'Tactical battle' })).toBeVisible({
      timeout: 3000
    });
  });
});

test('mobile startup reaches the canvas without a reload', async ({ page }) => {
  test.setTimeout(30000);
  const started = Date.now();
  let navigations = 0;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) navigations += 1;
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('game-canvas')).toBeVisible({ timeout: 8000 });
  await expect(page.getByTestId('player-status')).toHaveCount(0);
  expect(Date.now() - started).toBeLessThan(15000);
  expect(navigations).toBe(1);
});

test('reports and cleans up a lost map rendering context', async ({ page }) => {
  await page.goto('/');
  const canvas = page.getByTestId('game-canvas');
  await expect(canvas).toBeVisible({ timeout: 8000 });
  const prevented = await canvas.evaluate((element) => {
    const event = new Event('webglcontextlost', { cancelable: true });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(true);
  await expect(page.getByTestId('player-status')).toContainText('Unable to load the map renderer');
  await expect(page.locator('canvas')).toHaveCount(0);
});
