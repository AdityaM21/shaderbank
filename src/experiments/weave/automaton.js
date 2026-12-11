// Band-switched elementary cellular automaton.
//
// Row 0 is the seed. Every later row is computed from the row above with a
// 3-cell rule (Wolfram numbering: bit index = 4*left + 2*centre + right), and
// the rule changes every `bandHeight` rows. Each band starts from the last row
// of the band above; nothing is reseeded. With `clampEdges`, the first and
// last columns are forced off after every step, which is how the reference
// images behave.

// Small deterministic PRNG (mulberry32), so a seed number always gives the
// same pattern.
export function createRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomSeedRow(columns, random, density, mirror) {
  const row = new Uint8Array(columns);
  const half = mirror ? Math.ceil(columns / 2) : columns;
  for (let x = 0; x < half; x++) row[x] = random() < density ? 1 : 0;
  if (mirror) for (let x = half; x < columns; x++) row[x] = row[columns - 1 - x];
  return row;
}

export function parseSeedRow(bits) {
  return Uint8Array.from(bits, (c) => (c === "1" ? 1 : 0));
}

export function stepRow(previous, rule, clampEdges, out = new Uint8Array(previous.length)) {
  const n = previous.length;
  for (let x = 0; x < n; x++) {
    const left = x > 0 ? previous[x - 1] : 0;
    const right = x < n - 1 ? previous[x + 1] : 0;
    out[x] = (rule >> ((left << 2) | (previous[x] << 1) | right)) & 1;
  }
  if (clampEdges && n > 1) {
    out[0] = 0;
    out[n - 1] = 0;
  }
  return out;
}

// A running weave: `rows` rows of `columns` cells (0 or 1), top row first, in
// `grid`. `ruleForBand(bandIndex, firstRow)` picks the rule for a band and is
// given the row the band starts from. `advance()` scrolls by one row: the top
// row is dropped and a new row is computed at the bottom, so the pattern can
// run forever. `top` is how many rows have scrolled away.
export function createWeave({ seedRow, rows, bandHeight, ruleForBand, clampEdges }) {
  const columns = seedRow.length;
  const grid = new Uint8Array(columns * rows);
  let top = 0;
  let rule = 0;

  // `index` counts rows from the seed; row `index` is made from row `index - 1`.
  const produce = (index, previous, out) => {
    const step = index - 1;
    if (step % bandHeight === 0) rule = ruleForBand(step / bandHeight, previous);
    stepRow(previous, rule, clampEdges, out);
  };

  grid.set(seedRow, 0);
  for (let y = 1; y < rows; y++) {
    produce(y, grid.subarray((y - 1) * columns, y * columns), grid.subarray(y * columns, (y + 1) * columns));
  }

  return {
    grid,
    columns,
    rows,
    get top() {
      return top;
    },
    advance() {
      grid.copyWithin(0, columns);
      const last = (rows - 1) * columns;
      produce(top + rows, grid.subarray(last - columns, last), grid.subarray(last));
      top++;
    },
  };
}

// Picks a random rule that keeps the pattern alive. Many of the 256 rules wipe
// a row to all-off or all-on, and nothing downstream recovers from that, so a
// candidate is run for one band and kept only if its last row is still mixed.
export function pickLivelyRule(firstRow, bandHeight, clampEdges, random) {
  const columns = firstRow.length;
  let a = new Uint8Array(columns);
  let b = new Uint8Array(columns);
  let rule = 0;
  for (let attempt = 0; attempt < 32; attempt++) {
    rule = Math.floor(random() * 256);
    a.set(firstRow);
    for (let i = 0; i < bandHeight; i++) {
      stepRow(a, rule, clampEdges, b);
      [a, b] = [b, a];
    }
    let on = 0;
    for (let x = 0; x < columns; x++) on += a[x];
    const density = on / columns;
    if (density > 0.12 && density < 0.88) break;
  }
  return rule;
}

// The two reference images, recovered exactly (seed row and rule per band).
export const references = {
  Red: {
    seed: "1010011100011100111110101110000101010001101000111111110001011000101010000111010111110011100011100101",
    rules: [49, 122, 51, 71, 50, 228, 18, 206, 127, 180],
  },
  Blue: {
    seed: "1101001100001110110001101010001100111111000011010110101100001111110011000101011000110111000011001011",
    rules: [197, 222, 108, 28, 122, 54, 75, 237, 240, 199],
  },
};
