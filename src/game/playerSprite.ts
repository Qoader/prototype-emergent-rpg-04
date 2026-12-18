import { Container, Graphics, GraphicsContext } from 'pixi.js';
import type { Facing } from './movement';

export type PlayerAnimation = 'idle' | 'walk';
export type PlayerSprite = {
  view: Container;
  setFrame: (animation: PlayerAnimation, facing: Facing, index: number) => void;
};

const directions: Facing[] = ['south', 'west', 'east', 'north'];
const key = (animation: PlayerAnimation, facing: Facing, index: number) =>
  `${animation}:${facing}:${index}`;

function drawFrame(
  g: GraphicsContext,
  animation: PlayerAnimation,
  facing: Facing,
  index: number,
  adventurer: boolean,
  goblin: boolean
): GraphicsContext {
  const bob = animation === 'idle' ? (index ? -1 : 0) : index % 2;
  const step = animation === 'walk' ? ([0, 1, 0, -1][index] ?? 0) : 0;
  const skin = goblin ? '#76a653' : '#f2b38f';
  const hair = goblin ? '#355b35' : '#3c2630';
  const coat = goblin ? '#4f6b3b' : adventurer ? '#55734f' : '#4c6f8a';
  const trim = goblin ? '#b18b4c' : adventurer ? '#b38b55' : '#d9b36c';
  const boot = '#3a2c32';
  const face = goblin
    ? { x: -13, y: -38, width: 26, height: 8 }
    : { x: -8, y: -36, width: 16, height: 10 };
  // The logical frame is 48x48, centered on x=0, with the feet on y=0.
  if (facing === 'north') {
    g.rect(-10, -46 + bob, 20, 12)
      .fill(hair)
      .rect(face.x, face.y + bob, face.width, face.height)
      .fill(skin);
    if (goblin)
      g.poly([-13, -37 + bob, -22, -43 + bob, -12, -42 + bob])
        .fill(skin)
        .poly([13, -37 + bob, 22, -43 + bob, 12, -42 + bob])
        .fill(skin);
    g.rect(-16, -26 + bob, 32, 18)
      .fill(coat)
      .rect(-22, -26 + bob, 6, 14)
      .fill(trim)
      .rect(16, -26 + bob, 6, 14)
      .fill(trim);
  } else {
    g.rect(-10, -46 + bob, 20, 12)
      .fill(hair)
      .rect(face.x, face.y + bob, face.width, face.height)
      .fill(skin);
    if (goblin)
      g.poly([-13, -37 + bob, -22, -43 + bob, -12, -42 + bob])
        .fill(skin)
        .poly([13, -37 + bob, 22, -43 + bob, 12, -42 + bob])
        .fill(skin);
    if (facing === 'south')
      g.rect(-5, -32 + bob, 2, 2)
        .fill('#14213d')
        .rect(3, -32 + bob, 2, 2)
        .fill('#14213d');
    if (facing === 'east') g.rect(3, -32 + bob, 2, 2).fill('#14213d');
    if (facing === 'west') g.rect(-5, -32 + bob, 2, 2).fill('#14213d');
    g.rect(-16, -26 + bob, 32, 18)
      .fill(coat)
      .rect(-22, -24 + bob, 6, 14)
      .fill(trim)
      .rect(16, -24 + bob, 6, 14)
      .fill(trim);
  }
  if (adventurer && facing !== 'south') g.rect(-18, -23 + bob, 5, 12).fill('#70452f');
  g.rect(-12, -8 + bob, 10, 8 + Math.max(0, step))
    .fill(boot)
    .rect(2, -8 + bob, 10, 8 + Math.max(0, -step))
    .fill(boot);
  g.rect(-22, -20 + bob, 6, 4)
    .fill(trim)
    .rect(16, -20 + bob, 6, 4)
    .fill(trim);
  return g;
}

// Hundreds of characters share 3 looks × 24 poses: build each pose's geometry
// once and let every sprite reference it. Destroying a sprite's Graphics
// without `context: true` leaves these shared contexts intact.
const frameContexts = new Map<string, GraphicsContext>();
function frameContext(
  animation: PlayerAnimation,
  facing: Facing,
  index: number,
  adventurer: boolean,
  goblin: boolean
): GraphicsContext {
  const id = `${adventurer ? 'a' : goblin ? 'g' : 'p'}:${key(animation, facing, index)}`;
  let context = frameContexts.get(id);
  if (!context) {
    context = drawFrame(new GraphicsContext(), animation, facing, index, adventurer, goblin);
    frameContexts.set(id, context);
  }
  return context;
}
let shadowContext: GraphicsContext | undefined;

function createCharacterSprite(adventurer: boolean, goblin = false): PlayerSprite {
  const view = new Container();
  shadowContext ??= new GraphicsContext()
    .ellipse(0, 0, 16, 5)
    .fill({ color: '#18232a', alpha: 0.35 });
  view.addChild(new Graphics(shadowContext));
  const frames = new Map<string, Graphics>();
  for (const facing of directions)
    for (let index = 0; index < 4; index++) {
      const g = new Graphics(frameContext('walk', facing, index, adventurer, goblin));
      g.visible = false;
      frames.set(key('walk', facing, index), g);
      view.addChild(g);
    }
  for (const facing of directions)
    for (let index = 0; index < 2; index++) {
      const g = new Graphics(frameContext('idle', facing, index, adventurer, goblin));
      g.visible = false;
      frames.set(key('idle', facing, index), g);
      view.addChild(g);
    }
  // Only the outgoing and incoming poses change visibility.
  let current: Graphics | undefined;
  const setFrame = (animation: PlayerAnimation, facing: Facing, index: number) => {
    const next = frames.get(key(animation, facing, index % (animation === 'walk' ? 4 : 2)))!;
    if (next === current) return;
    if (current) current.visible = false;
    next.visible = true;
    current = next;
  };
  setFrame('idle', 'south', 0);
  return { view, setFrame };
}
export function createPlayerSprite(): PlayerSprite {
  return createCharacterSprite(false);
}
export function createAdventurerSprite(): PlayerSprite {
  return createCharacterSprite(true);
}
export function createGoblinSprite(): PlayerSprite {
  return createCharacterSprite(false, true);
}
