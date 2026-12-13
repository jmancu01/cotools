import { Resvg } from "@resvg/resvg-js";
import { readFileSync, writeFileSync } from "node:fs";
const svg = readFileSync("public/mark.svg", "utf8");
for (const width of [16, 32, 48, 128]) {
  writeFileSync(
    "public/icons/" + width + ".png",
    new Resvg(svg, { fitTo: { mode: "width", value: width } }).render().asPng(),
  );
}
