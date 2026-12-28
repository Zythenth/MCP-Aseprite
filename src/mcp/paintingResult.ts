import type { BridgeCanvasPayload } from "../image/bridgeCanvas.js";
import { paintingView } from "../image/paintingView.js";

/** What the bridge says of an intervention. */
export interface PaintedPart {
  intervention: { resultId?: string } & Record<string, unknown>;
  bounds?: { x: number; y: number; width: number; height: number };
  preview?: BridgeCanvasPayload;
}

/**
 * The picture of a result, with its number written in it and nowhere else. The next look asks for that
 * number, so an evaluation cannot be written by who did not get to see the picture.
 */
export function showPainted({ intervention, bounds, preview }: PaintedPart): { images: any[]; about: { intervention: object; view?: object } } {
  const { resultId, ...rest } = intervention;
  if (!preview) return { images: [], about: { intervention: { ...rest, next: "The picture did not come with this answer. Call observe_painting, which shows it with its number, or undo_intervention." } } };
  const { images, view } = paintingView(preview, bounds, { label: resultId });
  return { images, about: { intervention: rest, view } };
}
