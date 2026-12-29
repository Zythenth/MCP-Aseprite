import fs from "node:fs";
import path from "node:path";
export const OWNED_BY_LIBRARY = "it belongs to the art library, where a version never changes. Save it somewhere else, and send it to the library with library_submit.";
const DEFAULT_FOLDERS = { references: "references", standards: "standards", trials: "trials", production: "production", feedback: "feedback", lessons: "lessons", reviewGaps: "review-gaps", index: "library-index.json" };
const VERSION_FOLDER = /^v\d{3,4}$/i;
const isFile = (target) => fs.statSync(target, { throwIfNoEntry: false })?.isFile() ?? false;
/** Whether a folder holds the versions of an item. Other programs also call a folder "versions". */
function holdsVersions(folder) {
    try {
        return fs.readdirSync(path.join(folder, "versions"), { withFileTypes: true }).some((entry) => entry.isDirectory() && VERSION_FOLDER.test(entry.name));
    }
    catch {
        return false;
    }
}
/** Folders and files with a fixed place in the library of this folder, or null when it has none. */
function fixedPlaces(folder) {
    let config;
    try {
        config = JSON.parse(fs.readFileSync(path.join(folder, "library.json"), "utf8"));
    }
    catch {
        return null;
    }
    // Other programs have a library.json of their own.
    if (config?.format !== 1 || typeof config.project !== "string")
        return null;
    return ["library.json", ...Object.entries(DEFAULT_FOLDERS).map(([name, usual]) => typeof config.paths?.[name] === "string" ? config.paths[name] : usual)];
}
/**
 * Whether a file is one that the art library keeps: a frozen version, an official copy, a reference, a rule, what people said, what was learned from it, the list of what is to be made or its index.
 * The library is recognized by its own files, so this holds for every program that asks, whatever its settings.
 * Other folders beside it, such as the ones with work in progress, stay free. Expects a path without links.
 */
export function belongsToLibrary(file) {
    const target = path.resolve(file);
    const above = [];
    for (let folder = path.dirname(target);; folder = path.dirname(folder)) {
        above.push(folder);
        if (path.dirname(folder) === folder)
            break;
    }
    // A frozen version is recognized even while library.json is missing or has a mistake.
    if (above.some((folder) => VERSION_FOLDER.test(path.basename(folder)) && path.basename(path.dirname(folder)).toLowerCase() === "versions" && isFile(path.join(folder, "candidate.json"))))
        return true;
    for (const root of above) {
        const places = fixedPlaces(root);
        if (!places)
            continue;
        const inside = path.relative(root, target).split(path.sep).join("/").toLowerCase();
        if (places.some((place) => inside === place.toLowerCase() || inside.startsWith(`${place.toLowerCase()}/`)))
            return true;
        // The folder of an item is the one that holds its versions.
        if (above.slice(0, above.indexOf(root)).some(holdsVersions))
            return true;
    }
    return false;
}
//# sourceMappingURL=ownership.js.map