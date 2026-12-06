export const automaticStandards = [250, 150, 100, 75, 50, 37, 25, 20, 15, 10];

export function automaticGelFixture({ dark = false, absentTarget = false, twoLadders = false, noLadder = false, noise = .002 } = {}) {
  const width = 620, height = 500, gray = new Float32Array(width * height);
  const rowForMw = mw => 60 + 340 * Math.log(250 / mw) / Math.log(25);
  let seed = 21;
  for (let i = 0; i < gray.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    gray[i] = .08 + noise * (seed / 2 ** 32 - .5);
  }
  for (let lane = 0; lane < 5; lane++) {
    const ladder = !noLadder && (lane === 0 || (twoLadders && lane === 4));
    const masses = ladder ? automaticStandards : absentTarget && lane === 3 ? [18] : [50, 18];
    for (let y = 0; y < height; y++) {
      const value = masses.reduce((sum, mw) => sum + .65 * Math.exp(-.5 * ((y - rowForMw(mw) - (ladder ? 0 : lane - 2)) / 2.2) ** 2), 0);
      for (let x = 60 + lane * 100; x < 108 + lane * 100; x++) gray[y * width + x] += value;
    }
  }
  if (dark) for (let i = 0; i < gray.length; i++) gray[i] = 1 - gray[i];
  const data = Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 255 : Math.round(gray[Math.floor(i / 4)] * 255));
  return { name: 'automatic-gel.png', width, height, gray, grayBitDepth: 16, imageData: { width, height, data }, rowForMw };
}
