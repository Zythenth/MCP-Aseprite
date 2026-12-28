/** `1-4,7` */
export function listNumbers(numbers) {
    const runs = [];
    for (const number of numbers)
        if (runs.length && runs.at(-1)[1] === number - 1)
            runs.at(-1)[1] = number;
        else
            runs.push([number, number]);
    return runs.map(([from, to]) => from === to ? `${from}` : `${from}-${to}`).join(",");
}
//# sourceMappingURL=numberRuns.js.map