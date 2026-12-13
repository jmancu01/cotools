// Renders public/icons from the flat mark: a white blob on a near-black rounded square.
import { Resvg } from "@resvg/resvg-js";
import { readFileSync, writeFileSync } from "node:fs";

const mark = readFileSync("extension/assets/tansy-mark.svg", "utf8")
  .match(/ d="([^"]+)"/)[1];

for (const size of [16, 32, 48, 128]) {
  // The Chrome Web Store asks for 96px of art inside the 128px icon. Smaller sizes fill the canvas.
  const pad = size === 128 ? (128 * 16) / 96 : 0;
  const box = 128 + pad * 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${box} ${box}"><rect width="128" height="128" rx="28" fill="#0b0b0b"/><path transform="translate(18.24 18.24) scale(.9152)" fill="#fff" d="${mark}"/></svg>`;
  writeFileSync(
    `public/icons/${size}.png`,
    new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng(),
  );
}
