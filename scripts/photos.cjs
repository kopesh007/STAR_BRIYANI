const sharp = require("sharp"),
  fs = require("node:fs");
const dir = process.argv[2];
fs.mkdirSync("public/food", { recursive: true });
const photos = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith(".png"))
  .sort(
    (a, b) =>
      fs.statSync(dir + "/" + a).mtimeMs - fs.statSync(dir + "/" + b).mtimeMs,
  );
sharp(dir + "/" + photos[0])
  .resize(640)
  .webp({ quality: 85 })
  .toFile("public/food/1-small.webp");
photos.forEach(async (f, i) => {
  let p = sharp(dir + "/" + f);
  console.log(i + 1, f, (await p.metadata()).hasAlpha);
  await p
    .resize(i === 0 ? 1280 : 960)
    .webp({ quality: 88 })
    .toFile("public/food/" + (i + 1) + ".webp");
});
