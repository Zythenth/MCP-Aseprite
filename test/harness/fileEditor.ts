import { writeMockFile } from "../../src/mock/mockFiles.js";

/** Answers the commands that write files, for tests that replace the whole dispatcher. */
export function answerFileCommand(command: string, params: any, sprite: { width: number; height: number; frames: number; revision?: number }): any {
  const { width, height, frames, revision = 1 } = sprite;
  if (command === "save_sprite_copy") {
    writeMockFile(params.filePath, sprite);
    return { success: true, filePath: params.filePath, spriteId: 1, revision, width, height, frames };
  }
  if (command === "mark_sprite_saved") return { success: true, filename: params.filePath, isModified: false, revision };
  if (command === "export_png" || command === "export_sprite_sheet" || command === "render_animation_gif") {
    const count = params.frameNumbers?.length ?? 1;
    writeMockFile(params.outputPath, { width, height, frames: count });
    const durationsMs = Array.from({ length: count }, () => 100);
    return {
      success: true, outputPath: params.outputPath, frameNumber: params.frameNumber, frameNumbers: params.frameNumbers, width, height, revision,
      durationsMs, gifDurationsMs: durationsMs, totalDurationMs: count * 100, gifTotalDurationMs: count * 100,
    };
  }
  return undefined;
}
