// Sizes and the squares a space covers: no imports, so grid.js, abilities.js and effects.js share one reading without a cycle (2026-12-20,
// Astra's batch-5 review). Sizes as written anywhere ("med", "medium", "lg", "large" …).

export const SIZES = ["tiny", "small", "medium", "large", "huge", "gargantuan"];
export const SIZE_WORDS = { tiny: "tiny", sm: "small", med: "medium", lg: "large", huge: "huge", grg: "gargantuan" };

// A size as a number: tiny 0 … gargantuan 5; medium when unknown.
export function sizeRank(size) {
    const index = SIZES.indexOf(SIZE_WORDS[size] ?? size);
    return index < 0 ? 2 : index;
}

// Squares per side of a size's space: Tiny to Medium 1, Large 2, Huge 3, Gargantuan 4.
export const spaceWidth = (size) => { const rank = sizeRank(size); return rank <= 2 ? 1 : rank - 1; };

// The "x,y" squares of an n-square space at [x, y].
export const squaresAt = (x, y, n) => Array.from({ length: n * n }, (_, at) => `${x + (at % n)},${y + Math.floor(at / n)}`);

const edge = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
// Whether a wall (map.walls, "x,y|x,y") runs between two squares inside an n-square space at [x, y].
export function wallInside(walls, x, y, n) {
    if (!walls?.size) return false;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        if (i + 1 < n && walls.has(edge(`${x + i},${y + j}`, `${x + i + 1},${y + j}`))) return true;
        if (j + 1 < n && walls.has(edge(`${x + i},${y + j}`, `${x + i},${y + j + 1}`))) return true;
    }
    return false;
}
