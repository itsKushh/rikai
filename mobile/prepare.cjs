const fs = require("node:fs"),
  path = require("node:path");
process.chdir(__dirname);
const copy = (from, to) => {
  fs.mkdirSync(path.dirname("Resources/" + to), { recursive: true });
  fs.cpSync(from, "Resources/" + to, { recursive: true });
};
copy("web", "remote");
for (const f of [
  "inter",
  "nucleo",
  "tournament/controls.css",
  "rikai-mini-icon.png",
])
  copy("../assets/" + f, f);
copy("node_modules/jsqr/dist/jsQR.js", "remote/jsQR.js");
copy("node_modules/jsqr/LICENSE", "remote/jsQR-LICENSE.txt");
const catalog = require("../assets/locales.json");
const entries = Object.fromEntries(
  require("./labels.json").map((k) => {
    if (!catalog[k]) throw new Error(k);
    return [k, catalog[k]];
  }),
);
fs.writeFileSync(
  "Resources/remote/locales.js",
  "window.strings=" + JSON.stringify(entries),
);
