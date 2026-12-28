export interface RgbaColor {
    r: number;
    g: number;
    b: number;
    a: number;
}
export interface LabColor {
    l: number;
    a: number;
    b: number;
}
export declare function rgbaToHex(color: RgbaColor): string;
export declare function parseHexColor(input: string): RgbaColor;
export declare function rgbToLab(color: RgbaColor): LabColor;
/** CIEDE2000 perceptual color difference. */
export declare function deltaE2000(left: LabColor, right: LabColor): number;
//# sourceMappingURL=color.d.ts.map