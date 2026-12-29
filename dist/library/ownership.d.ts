export declare const OWNED_BY_LIBRARY = "it belongs to the art library, where a version never changes. Save it somewhere else, and send it to the library with library_submit.";
/**
 * Whether a file is one that the art library keeps: a frozen version, an official copy, a reference, a rule, what people said, what was learned from it, the list of what is to be made or its index.
 * The library is recognized by its own files, so this holds for every program that asks, whatever its settings.
 * Other folders beside it, such as the ones with work in progress, stay free. Expects a path without links.
 */
export declare function belongsToLibrary(file: string): boolean;
//# sourceMappingURL=ownership.d.ts.map