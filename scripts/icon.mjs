// Original wheel-thrown bowl and rising sun. Opaque RGB for the app store.
import { deflateSync, crc32 } from "node:zlib";
import { writeFileSync } from "node:fs";
const word = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const chunk = (name, data) => {
  const block = Buffer.concat([Buffer.from(name), data]);
  return Buffer.concat([word(data.length), block, word(crc32(block))]);
};
const n = 1024,
  b = Buffer.alloc(n * (n * 3 + 1));
function pixel(x, y) {
  const clay = [153, 62, 37],
    paper = [255, 238, 205];
  if (x * x + (y + 150) ** 2 < 113 ** 2 && y < -50) return [255, 181, 93];
  if (y > 186 && y < 224 && Math.abs(x) < 114) return paper;
  if (y > -24 && y < 164 && x * x + (y + 114) ** 2 < 300 ** 2) {
    if (y > 26 + x * x * 0.0004 && y < 50 + x * x * 0.0004) return clay;
    return paper;
  }
  return clay;
}
for (let j = 0; j < n; j++)
  for (let i = 0; i < n; i++) {
    const pos = j * (3 * n + 1) + 3 * i + 1;
    const samples = [0, 1, 2, 3].map((k) =>
      pixel(i - 512 + (k % 2) / 2, j - 512 + Math.floor(k / 2) / 2),
    );
    for (let c = 0; c < 3; c++)
      b[pos + c] = samples.reduce((sum, p) => sum + p[c], 0) / 4;
  }
writeFileSync(
  new URL("../apps/mobile/icon.png", import.meta.url),
  Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk(
      "IHDR",
      Buffer.concat([word(n), word(n), Buffer.from([8, 2, 0, 0, 0])]),
    ),
    chunk("IDAT", deflateSync(b)),
    chunk("IEND", Buffer.alloc(0)),
  ]),
);
