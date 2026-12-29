import type { Atlas } from "./atlas.js";
import type { SheetLayout } from "./sheetLayout.js";

function textOf(value: string): string {
  return JSON.stringify(value).replace(/^"|"$/g, "");
}

/** The same regions and animations as in the atlas, as a resource that Godot 4 opens by itself. */
export function godotSpriteFrames({ frames, animations, canvas }: Pick<Atlas, "frames" | "animations" | "canvas">, texturePath: string): string {
  // With the margin, a frame that was cut has the size of the canvas again, and its art is where it was.
  const marginOf = ({ width, height, offset }: Atlas["frames"][number]): string => canvas && offset && (width < canvas.width || height < canvas.height) ? `\nmargin = Rect2(${offset.x}, ${offset.y}, ${canvas.width - width}, ${canvas.height - height})` : "";
  const regions = frames.map((frame, index) => `[sub_resource type="AtlasTexture" id="AtlasTexture_${index + 1}"]\natlas = ExtResource("1_texture")\nregion = Rect2(${frame.x}, ${frame.y}, ${frame.width}, ${frame.height})${marginOf(frame)}`);
  // With a speed of 1, the duration of a frame is in seconds.
  const played = animations.map((animation) => `{
"frames": [${animation.frames.map((frame) => `{
"duration": ${frames[frame].durationMs / 1000},
"texture": SubResource("AtlasTexture_${frame + 1}")
}`).join(", ")}],
"loop": ${animation.loop},
"name": &"${textOf(animation.name)}",
"speed": 1.0
}`);
  return `[gd_resource type="SpriteFrames" load_steps=${frames.length + 2} format=3]\n\n${sheetAt(texturePath)}\n\n${regions.join("\n\n")}\n\n[resource]\nanimations = [${played.join(", ")}]\n`;
}

const sheetAt = (texturePath: string): string => `[ext_resource type="Texture2D" path="${textOf(texturePath)}" id="1_texture"]`;

/** One piece of one frame, by itself: with nine slices, as the box that a panel or a button stretches, and without them as a texture. */
export function godotPiece({ frames, regions = [] }: Pick<Atlas, "frames" | "regions">, name: string, frame: number, texturePath: string): string {
  const { x, y, width, height, margins } = regions.find((region) => region.name === name && region.frames.includes(frame))!, { x: left, y: top, offset } = frames[frame];
  const place = `Rect2(${left + x - offset!.x}, ${top + y - offset!.y}, ${width}, ${height})`;
  const body = margins
    ? `texture = ExtResource("1_texture")\n${(["left", "top", "right", "bottom"] as const).map((side) => `texture_margin_${side} = ${margins[side]}.0\n`).join("")}region_rect = ${place}`
    : `atlas = ExtResource("1_texture")\nregion = ${place}`;
  return `[gd_resource type="${margins ? "StyleBoxTexture" : "AtlasTexture"}" load_steps=2 format=3]\n\n${sheetAt(texturePath)}\n\n[resource]\n${body}\n`;
}

/** Every frame as a tile, to paint a TileMapLayer with. A tile is known by its column and row in the sheet. */
export function godotTileSet(count: number, { columns, spacing, frameWidth, frameHeight }: SheetLayout, texturePath: string): string {
  const size = `Vector2i(${frameWidth}, ${frameHeight})`, tiles = Array.from({ length: count }, (_, index) => `${index % columns}:${Math.floor(index / columns)}/0 = 0`);
  return `[gd_resource type="TileSet" load_steps=3 format=3]\n\n${sheetAt(texturePath)}\n\n[sub_resource type="TileSetAtlasSource" id="TileSetAtlasSource_1"]\ntexture = ExtResource("1_texture")\n${spacing ? `separation = Vector2i(${spacing}, ${spacing})\n` : ""}texture_region_size = ${size}\n${tiles.join("\n")}\n\n[resource]\ntile_size = ${size}\nsources/0 = SubResource("TileSetAtlasSource_1")\n`;
}
