"use strict";

// One reusable tile, animated in discrete steps instead of regenerating noise every frame.
let grainTile;
function grainTexture() {
  if (grainTile) return grainTile;
  const tile = document.createElement("canvas");
  tile.width = tile.height = 144;
  const ctx = tile.getContext("2d");
  const noise = ctx.createImageData(tile.width, tile.height);
  for (let i = 0; i < noise.data.length; i += 4) {
    const n = Math.floor(Math.random() * 256);
    noise.data.set([n, n, n, 255], i);
  }
  ctx.putImageData(noise, 0, 0);
  grainTile = "url(" + tile.toDataURL() + ")";
  return grainTile;
}

function updateMaterials(root, view, frame, event, reduced) {
  const { cfg, play, visible, mode } = frame;
  const data = root.dataset;
  const skin = data.layout;
  const playing = play === "playing" && visible;
  const motion = playing && !reduced && !cfg.economy && !root.closest(".placing");
  const speed = cfg.duration || 380;
  const opening =
    view.lastSkin !== skin || (view.wasPaused && playing) || event === "change" || event === "in";
  data.moving = String(!!motion);
  const grain =
    skin === "radio" && data.cover !== "Aucune"
      ? (cfg.radioGrain ?? 32) / 100
      : skin === "cinema" ? 0.08 : 0;
  if (view.grain !== grain) root.style.setProperty("--grain", grain ? grainTexture() : "none");
  view.grain = grain;
  root.style.setProperty("--grain-alpha", grain);
  data.grain = String(grain > 0);

  // The cover and indicator stay mounted as the capsule contracts. Repeated state
  // polls must not postpone collapse. Give timed QR and queue items room to finish.
  const compact =
    skin === "island" &&
    playing &&
    !reduced &&
    cfg.islandCompact !== false &&
    data.cover !== "Aucune" &&
    cfg.indicator !== false &&
    mode !== "mini" &&
    !frame.qr &&
    !frame.next &&
    !frame.history &&
    !root.closest(".placing");
  const delay = compact ? (cfg.islandDelay ?? 6) : 0;
  if (opening || delay !== view.islandDelay) {
    clearTimeout(view.islandTimer);
    data.rest = "false";
    view.islandDelay = delay;
    if (delay)
      view.islandTimer = setTimeout(() => {
        data.rest = "true";
        for (const line of view.lines) line.animation?.pause();
      }, delay * 1000);
  }
  if (opening || event === "out" || !motion) {
    for (const effect of view.sceneEffects || []) effect.cancel();
    view.sceneEffects = [];
    const preset = event === "in" ? cfg.enter : cfg.change;
    if (motion && preset !== "Aucune" && !hasPartEdits(cfg,event==="in"?"enter":"change") && event !== "out") {
      const animate = (selector, frames, duration) => {
        view.sceneEffects.push(
          root.querySelector(selector).animate(frames, { duration, easing: widgetEase }),
        );
      };
      if (skin === "island") {
        animate(
          ".mw-info",
          [{ scale: ".84 .93" }, { scale: "1.025 1.04", offset: 0.64 }, { scale: "1" }],
          speed * 1.35,
        );
      } else if (skin === "cinema") {
        const reveal = Math.max(850, speed * 2);
        animate(
          ".mw-surface",
          [{ clipPath: "inset(49% 0)" }, { clipPath: "inset(0% 0)" }],
          reveal,
        );
        animate(
          ".mw-copy",
          [
            { opacity: 0, scale: ".94" },
            { opacity: 0, offset: 0.21 },
            { opacity: 1, scale: "1" },
          ],
          reveal * 1.5,
        );
      }
    }
  }
  const glass = skin === "liquid" || skin === "glass";
  if (glass && visible && mode !== "mini" && !cfg.economy && (cfg.glassDepth ?? 75) > 0) {
    if (!view.lens) view.lens = createLens(root);
    view.lens.update(view.art, cfg, motion, skin);
  } else if (view.lens) {
    view.lens.dispose();
    view.lens = null;
  }
}

// Signed distance to a rounded rectangle. Its gradient points outwards along
// the rim, so the refracted image turns continuously through the four corners.
// The actual OBS scene is outside this browser's compositing boundary.
const lensFragment = `
precision highp float;
uniform vec2 size;
uniform sampler2D source;
uniform float time, power, radius, hasImage, ratio, lightMode, depth;
uniform vec3 tint;
uniform vec2 focus;
uniform float zoom;

vec2 photo(vec2 p) {
  vec2 fit = vec2(size.x/size.y/ratio,ratio*size.y/size.x);
  return clamp((p - focus)*min(fit,1.)/zoom+focus,.002,.998);
}
void main() {
  vec2 uv = gl_FragCoord.xy / size;
  uv.y = 1.-uv.y;
  vec2 p = (uv-.5)*size;
  vec2 q = abs(p)-size*.5+radius;
  vec2 outside = max(q,0.);
  float d = radius-length(outside)-min(max(q.x,q.y),0.);
  if (d<0.) discard;
  vec2 normal = length(outside)>.001 ? normalize(outside)*sign(p)
     : (q.x>q.y ? vec2(sign(p.x),0.) : vec2(0.,sign(p.y)));
  float band = mix(.135,.215,depth)*size.y;
  float t = clamp(1.-d/band,0.,1.);
  float bevel = t*t*(3.-2.*t);
  float bend = (sin(t*2.35)*.72 + t*t*.23)*bevel;
  float theta = time*.52;
  vec2 light = normalize(vec2(-.83+.65*sin(theta),-.77+.51*cos(theta)));
  float ndl = dot(normal,light);
  float ripple = sin(uv.x*9.+uv.y*4.+theta*2.);
  vec2 delta = normal*(bend*band*(1.55+.24*ripple)*power)/size;
  vec2 sampleAt = uv - delta + vec2(.007*ripple,.009*cos(theta+uv.x*6.))*bevel;
  vec3 img = vec3(texture2D(source,photo(sampleAt-delta*.085)).r,
                  texture2D(source,photo(sampleAt)).g,
                  texture2D(source,photo(sampleAt+delta*.085)).b);
  float key = pow(max(0.,ndl),5.);
  float fill = pow(max(0.,-ndl),4.);
  float sparkle = .5+.5*cos(uv.x*13.+uv.y*6.-theta*2.);
  float rim = exp(-d*1.6);
  float inner = exp(-abs(d-band*.63)*.68);
  float shine = rim*(.19+1.4*key+1.1*fill+sparkle*.78)
              + bevel*(.03+key*.49+fill*.21)*(.27+.73*sparkle)
              + inner*pow(sparkle,4.)*.24;
  float sweep = pow(max(0.,cos(uv.x*6.7+uv.y*1.55-theta)),16.)*.14;
  float caustic = pow(max(0.,cos(uv.x*9.+uv.y*2.+theta)),6.)*exp(-abs(d-band*.37)*.54);
  shine += caustic*.32;
  vec3 base = mix(tint,img,hasImage*.88);
  base = mix(base,vec3(lightMode),.16);
  vec3 color = base*(.6+.47*bevel) + mix(vec3(.86,.95,1.),vec3(1.,.96,.9),sparkle)*(shine+sweep);
  float alpha = min(.995, (.08 + bevel*.79 + shine + sweep*2.3)*power);
  gl_FragColor = vec4(color,alpha);
}
`;

function createLens(root) {
  const canvas = document.createElement("canvas");
  canvas.className = "mw-lens";
  const fallback = { update() {}, dispose() {} };
  const gl = canvas.getContext("webgl", {
    alpha: true,
    antialias: false,
    premultipliedAlpha: false,
    depth: false,
    powerPreference: "low-power",
  });
  if (!gl) return fallback;
  const release = () => gl.getExtension("WEBGL_lose_context")?.loseContext();
  const program = gl.createProgram();
  function compile(type, src) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  compile(gl.VERTEX_SHADER, "attribute vec2 p; void main(){gl_Position=vec4(p,0.,1.);}");
  compile(gl.FRAGMENT_SHADER, lensFragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    release();
    return fallback;
  }
  gl.useProgram(program);
  const locations = {};
  for (const key of [
    "size",
    "time",
    "power",
    "radius",
    "hasImage",
    "ratio",
    "lightMode",
    "depth",
    "tint",
    "focus",
    "zoom",
  ])
    locations[key] = gl.getUniformLocation(program, key);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const pos = gl.getAttribLocation(program, "p");
  gl.enableVertexAttribArray(pos);
  gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
    gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    1,
    1,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    new Uint8Array([0, 0, 0, 255]),
  );
  const surface = root.querySelector(".mw-surface");
  surface.append(canvas);
  // Only a small texture is needed at the rim. Use the already playing muted
  // video, never a new video decoder. Fall back to tint if image CORS is denied.
  const sample = document.createElement("canvas");
  const ctx = sample.getContext("2d");
  let timer,
    alive = true,
    animating,
    image,
    config,
    style,
    sourceURL,
    lastFrame,
    tex,
    elapsed = 0,
    previous = 0;
  function render() {
    clearTimeout(timer);
    if (!alive || gl.isContextLost()) return;
    const now = performance.now();
    if (animating && previous) elapsed += Math.min(120, now - previous);
    previous = now;
    const movie =
      root.dataset.film === "true" && config.background === "Canvas" && root.querySelector(".mw-film");
    const film = movie && movie.readyState >= 2;
    const media = film ? movie : image;
    const w = film ? movie.videoWidth : image?.naturalWidth;
    const h = film ? movie.videoHeight : image?.naturalHeight;
    const name = film ? "film" : "art";
    const alpha = (config[name + "Opacity"] ?? 100) / 100;
    let valid = !!w && !!h && config.background !== "Uni" && alpha > 0;
    if (valid && (tex !== media || (film && lastFrame !== movie.currentTime))) {
      if (tex !== media) {
        sample.width = Math.round((200 * w) / Math.max(w, h));
        sample.height = Math.round((200 * h) / Math.max(w, h));
      }
      try {
        ctx.drawImage(media, 0, 0, sample.width, sample.height);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sample);
        tex = media;
        lastFrame = movie?.currentTime;
      } catch {
        valid = false;
      }
    }
    const wide = style === "liquid";
    const [width, height] = wide ? [436, 102] : [422, 128];
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    }
    gl.uniform2f(locations.size, width, height);
    gl.uniform1f(locations.time, elapsed / 1000);
    gl.uniform1f(locations.radius, wide ? 51 : 32);
    gl.uniform1f(locations.lightMode, config.tone === "Clair" ? 1 : 0);
    gl.uniform1f(locations.depth, wide ? 0 : 1);
    gl.uniform1f(locations.power, (config.glassDepth ?? 75) / 85);
    gl.uniform1f(locations.hasImage, valid ? alpha : 0);
    gl.uniform1f(locations.ratio, valid ? w / h : 1);
    gl.uniform2f(locations.focus, (config[name + "X"] ?? 50) / 100, (config[name + "Y"] ?? 50) / 100);
    gl.uniform1f(locations.zoom, (config[name + "Zoom"] ?? 100) / 100);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (animating && (root.closest(".obs") || !document.hidden)) timer = setTimeout(render, 1000 / 24);
  }
  return {
    update(art, cfg, moving, skin) {
      if (!animating) previous = 0;
      config = cfg;
      style = skin;
      animating = moving;
      const tint = root.style.getPropertyValue("--mw-tint").match(/[a-f0-9]{2}/gi);
      gl.uniform3f(locations.tint, ...tint.map((v) => parseInt(v, 16) / 255));
      const url = cfg.background === "Uni" ? "" : art;
      if (url !== sourceURL) {
        sourceURL = url;
        if (image) image.onload = null;
        image = null;
        if (url) {
          image = new Image();
          image.crossOrigin = "anonymous";
          image.onload = render;
          image.src = url;
        }
      }
      render();
    },
    dispose() {
      alive = false;
      clearTimeout(timer);
      if (image) image.onload = null;
      canvas.remove();
      release();
    },
  };
}
