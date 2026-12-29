/**
 * What each parameter is, for the ones whose tool does not say more. A parameter without a
 * description, here or in its tool, is refused when the tool is registered.
 */
export const PARAMETER_TEXT = {
    // Where
    x: "Column, from 0 at the left", y: "Row, from 0 at the top", dx: "Columns to the right", dy: "Rows down",
    width: "In pixels", height: "In pixels", bounds: "Rectangle in canvas pixels", region: "Only this rectangle", target: "Where it is, in canvas pixels",
    frameNumber: "Counts from 1. Default: the active frame", fromFrame: "First frame, from 1", toFrame: "Last frame, included",
    sourceFrame: "Frame to take from, from 1", targetFrame: "Frame to put it in, from 1", frameA: "One frame, from 1", frameB: "The other frame, from 1",
    frameNumbers: "Frames, from 1", frameRange: "First and last frame", from: "First frame", to: "Last frame", frameOrRange: "A frame, or the first and last ones",
    tagName: "Name of the tag", sourceTagName: "Tag to take from", targetTagName: "Tag to write to",
    // What it is called and how it looks
    name: "Its name", newName: "New name", title: "Short title", description: "What it is", label: "Short name for it", summary: "In a few words", notes: "Anything worth keeping",
    color: "Hex color", data: "Text kept with it", opacity: "0 to 255", blendMode: "How it mixes with what is below", scale: "Whole number of times larger", scales: "Whole numbers of times larger",
    direction: "Which way it goes", repeats: "0 repeats without end", center: "Rectangle of the middle part, for nine slices", pivot: "Point inside the slice",
    // How to do it
    returnPreview: "Also answer with the picture", confirm: "Must be true", replaceExisting: "Replace the cel that is there", overwrite: "Replace files that exist",
    pass: "Stage of the drawing", steps: "How many", limit: "How many at most", gap: "Pixels between the pictures", spacing: "Pixels between the frames", columns: "Pictures in each row",
    layout: "How the frames are placed", format: "Kind of file or of answer", outputDirectory: "Folder to write to", inputDirectory: "Folder to read from", baseName: "Start of the file names",
    operation: "What to do with the selection that there is", recursive: "Also look inside folders", maxDepth: "Folders inside folders", maxResults: "How many at most", maxFindings: "How many at most",
    pivotSliceName: "Slice whose pivot is exported", events: "Moments to export with the animation", payload: "Any data that goes with the event", type: "Which kind",
    // Tiles
    tilesetIndex: "Counts from 0", tileIndex: "Tile of the tileset. 0 is empty", tileWidth: "In pixels", tileHeight: "In pixels", tileCount: "How many tiles", baseIndex: "Number shown for the first tile",
    pixels: "Pixels to change", tiles: "Places of the map and the tile of each one", xFlip: "Mirrored left to right", yFlip: "Mirrored top to bottom", diagonalFlip: "Columns and rows exchanged",
    // Color
    baseColor: "Color that the ramp is made from", shadowLightness: "Lightness of the darkest, 0 to 1", highlightLightness: "Lightness of the lightest, 0 to 1", includeTransparent: "Also consider transparent entries",
    colorA: "One color", colorB: "The other color", matrixSize: "Size of the pattern", nearDuplicateThreshold: "How different two colors may be and still count as the same",
    // Animation
    inBetweenFrames: "How many to make", easing: "How the speed changes", keyPoses: "Poses already drawn, by direction", contacts: "Where each foot touches the ground, frame by frame",
    action: "What the character does", directions: "How many directions", frames: "Frames in each direction", fps: "Frames per second", stridePx: "Pixels of one step", style: "How it is drawn",
    tagPrefix: "Start of the name of each tag", attackKind: "For an attack", hitForcePx: "Pixels that a hit pushes", damageType: "For being hit", deathStyle: "For dying", interactionKind: "For using something",
    targetHeightPx: "Height of what is touched", targetOffsetX: "Columns to what is touched", targetOffsetY: "Rows to what is touched",
    id: "Name of the point", positions: "Where it is in each frame", maxDisplacement: "Pixels it may move", groundContacts: "Feet on the ground, frame by frame", groundY: "Row of the ground",
    armSwings: "Hands, frame by frame", axis: "Along columns or rows", leftHand: "Where it is", rightHand: "Where it is", maxVerticalBobPx: "Pixels the body may go up and down",
    walkReference: "The walk to compare with", walkContactFrameCount: "Frames with a foot on the ground in the walk",
    hasHandedWeapon: "Holds something in one hand", hasReadableText: "Has text that would be mirrored", hasAsymmetricScars: "Has marks on one side only", hasAsymmetricLighting: "Is lit from one side",
    hasAsymmetricEquipment: "Wears something on one side only", declaredNonMirrorable: "The user said not to mirror it",
    // Reviews, plans and live painting
    operationId: "From the answer that asked to check it", snapshotId: "From list_live_painting_snapshots", checkpointId: "From create_review_checkpoint", waiverId: "From list_lint_waivers",
    stage: "Which stage", stages: "Stages, in order", comment: "What you will do in it", speed: "How fast the pixels appear", threshold: "How different a pixel may be, 0 to 255",
    rule: "Which check", reason: "Why it is accepted", severity: "How bad it is", evidence: "What shows it", suggestion: "How to fix it", role: "What this frame is for", authorId: "Who made it",
    dimensions: "Of the reference, in pixels", hasTransparency: "Whether it has transparent pixels", transparentPixels: "How many", translucentPixels: "How many",
    observedPalette: "Colors seen in it", allowedColors: "Colors that may be used", newColorsJustification: "Why a color that is not in it is needed", loopType: "How it repeats",
    // Library, project profile and export
    assetId: "Name of the item in the library", faction: "As the project calls it", entity: "Which one, such as archer", animation: "Such as walk or attack", category: "As the project groups its art",
    includeExternal: "Also references from outside, always apart", author: "Who made it", allowedUse: "What it may be used for", note: "Anything worth keeping", tags: "Words to find it by",
    pieces: "What has to be drawn", state: "Only the ones like this", offset: "How many to skip", showRules: "Only give the rules, to read before drawing", why: "The reason", facing: "Side the character looks at", measure: "What is counted", min: "At least", max: "At most", mode: "What to answer", version: "Default: the newest",
};
//# sourceMappingURL=parameterText.js.map