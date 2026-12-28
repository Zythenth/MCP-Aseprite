/** Which code a process runs. Copies of the same code have the same `build`, wherever they are. */
export interface BuildInfo {
    version: string;
    build: string;
}
/** Read once, because an update can replace the files while the process runs. */
export declare function ownBuild(): BuildInfo;
/** The build of the extension that comes with this server, or null when it is not here. */
export declare function expectedExtensionBuild(): string | null;
export declare function isOlder(version: string, than: string): boolean;
export declare function parseBuild(value: unknown): BuildInfo | undefined;
//# sourceMappingURL=build.d.ts.map