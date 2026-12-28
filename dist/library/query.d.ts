import type { Subject } from "./cards.js";
import type { ArtLibrary } from "./library.js";
/** What is going to be drawn, or what is being looked for. */
export interface Topic extends Subject {
    assetId?: string;
    tags?: string[];
}
export interface QueryPicture {
    type: "image";
    data: string;
    mimeType: "image/png";
}
export interface QueryAnswer {
    pictures: QueryPicture[];
    body: Record<string, unknown>;
}
/** One short line, so that a card cannot fill the answer or pretend to be part of it. */
export declare function quote(text: string | undefined | null, length: number): string | undefined;
export declare class LibraryQuery {
    private readonly library;
    constructor(library: ArtLibrary);
    /** What to look at before drawing: approved art by closeness, then why others were refused. Outside images only when asked, and apart. */
    browse(topic: Topic, { limit, external, sheet }?: {
        limit?: number;
        external?: boolean;
        sheet?: boolean;
    }): QueryAnswer;
    private externals;
    /** One or two entries enlarged, with what is known about them. */
    detail(ids: readonly string[], version?: number): QueryAnswer;
    /** Every version of one item, with dates and reasons. */
    history(assetId: string): QueryAnswer;
}
//# sourceMappingURL=query.d.ts.map