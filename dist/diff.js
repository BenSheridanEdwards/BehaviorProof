// A small line diff for test blocks: full context, "-" for base-only lines,
// "+" for head-only lines. Blocks are short, so a plain LCS is enough.
export function lineDiff(before, after) {
    const a = before.replace(/\r\n/g, "\n").split("\n");
    const b = after.replace(/\r\n/g, "\n").split("\n");
    const table = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i -= 1)
        for (let j = b.length - 1; j >= 0; j -= 1)
            table[i][j] =
                a[i] === b[j]
                    ? table[i + 1][j + 1] + 1
                    : Math.max(table[i + 1][j], table[i][j + 1]);
    const lines = [];
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
        if (a[i] === b[j]) {
            lines.push(` ${a[i]}`);
            i += 1;
            j += 1;
        }
        else if (table[i + 1][j] >= table[i][j + 1]) {
            lines.push(`-${a[i]}`);
            i += 1;
        }
        else {
            lines.push(`+${b[j]}`);
            j += 1;
        }
    }
    while (i < a.length)
        lines.push(`-${a[i++]}`);
    while (j < b.length)
        lines.push(`+${b[j++]}`);
    return lines.join("\n");
}
