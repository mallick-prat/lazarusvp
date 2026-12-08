// Shared by every page: the footer clock and the moving marble.

// The visitor's local date and time, to the second: 12/8/2026   13:53:35
(() => {
  const el = document.getElementById('now');
  if (!el) return;
  const pad = n => String(n).padStart(2, '0');
  const tick = () => {
    const d = new Date();
    el.dateTime = d.toISOString();
    el.textContent = `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}   ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    setTimeout(tick, 1000 - d.getMilliseconds());
  };
  tick();
})();

// Slowly warps the marble so it flows like liquid stone, with a soft light that follows the pointer.
(() => {
  const canvas = document.getElementById('flow');
  if (!canvas) return;
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' });
  if (!gl) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const vert = 'attribute vec2 p;varying vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0.,1.);}';
  const frag = `
    precision highp float;
    varying vec2 v;
    uniform sampler2D tex;
    uniform vec2 res, img, light;
    uniform float t, glow;
    float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float n(vec2 p){
      vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
      return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
    }
    float fbm(vec2 p){ float s = 0., a = .5; for (int k = 0; k < 4; k++){ s += a * n(p); p = p * 2.03 + 17.1; a *= .5; } return s; }
    void main(){
      vec2 uv = vec2(v.x, 1. - v.y);                      // screen, y down
      float ra = res.x / res.y, ia = img.x / img.y;
      vec2 fit = ra > ia ? vec2(1., ia / ra) : vec2(ra / ia, 1.);
      vec2 q = (uv - .5) * fit * .88 + .5;                // cover, zoomed in so the warp never shows an edge
      vec2 w = vec2(fbm(q * 2.2 + vec2(t * .020, -t * .013)), fbm(q * 2.2 + vec2(5.2 - t * .017, 1.3 + t * .011)));
      q += (w - .5) * .06;
      vec2 d = (uv - light) * vec2(ra, 1.);
      float m = exp(-dot(d, d) * 6.) * glow;
      q -= (uv - light) * fit * m * .045;                // the stone bends a little toward the light
      vec3 col = texture2D(tex, clamp(q, 0., 1.)).rgb;
      float band = smoothstep(.56, .86, fbm(q * 3. + w * 2. + t * .03));
      col += vec3(.20, .42, .75) * band * .16;           // slow sheen drifting through the veins
      col += vec3(.38, .58, 1.) * m * .2;
      gl_FragColor = vec4(col, 1.);
    }`;

  const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, vert));
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, frag));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
  gl.useProgram(prog);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const p = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(p);
  gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
  const u = name => gl.getUniformLocation(prog, name);
  const U = { res: u('res'), img: u('img'), light: u('light'), t: u('t'), glow: u('glow') };

  const size = () => {
    const dpr = Math.min(devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(innerWidth * dpr);
    canvas.height = Math.round(innerHeight * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(U.res, canvas.width, canvas.height);
  };

  // the light drifts on its own, and follows the pointer while it moves
  let px = .5, py = .5, lastMove = -1e9, lx = .5, ly = .5, glow = 0;
  addEventListener('pointermove', e => { px = e.clientX / innerWidth; py = e.clientY / innerHeight; lastMove = performance.now(); }, { passive: true });

  const img = new Image();
  img.onload = () => {
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    gl.uniform2f(U.img, img.naturalWidth, img.naturalHeight);
    size();

    const t0 = performance.now();
    const draw = now => {
      const s = (now - t0) / 1000;
      const active = now - lastMove < 2500;
      const tx = active ? px : .5 + .28 * Math.sin(s * .07), ty = active ? py : .5 + .2 * Math.sin(s * .053 + 1.7);
      lx += (tx - lx) * .04; ly += (ty - ly) * .04;
      glow += ((active ? 1 : .55) - glow) * .03;
      gl.uniform1f(U.t, still ? 0 : s);
      gl.uniform2f(U.light, lx, ly);
      gl.uniform1f(U.glow, still ? .4 : glow);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    addEventListener('resize', () => { size(); if (still) draw(performance.now()); });
    if (still) { lx = .5; ly = .45; draw(t0); }
    else requestAnimationFrame(function loop(now) { draw(now); requestAnimationFrame(loop); });
    requestAnimationFrame(() => canvas.classList.add('on'));
  };
  img.src = '/assets/marble.webp';
  canvas.addEventListener('webglcontextlost', () => canvas.classList.remove('on'));
})();
