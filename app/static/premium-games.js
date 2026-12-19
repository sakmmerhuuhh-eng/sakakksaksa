/* OWERPASS Premium Arcade — server-settled rounds, procedural high-detail scenes. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const money = n => Number(n || 0).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const reduced = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const api = (path, opts) => {
    if (typeof window.api !== 'function') throw new Error('API магазина не загружен. Обновите страницу.');
    return window.api(path, opts);
  };
  const requestId = () => (crypto.randomUUID?.() || `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).slice(0, 48);
  const postRound = (game, bet, extra = {}) => api(`/api/arcade/${game}`, {
    method: 'POST', body: JSON.stringify({ request_id: requestId(), bet, ...extra })
  });
  const haptic = kind => {
    try {
      const h = window.Telegram?.WebApp?.HapticFeedback;
      if (kind === 'success' || kind === 'error') h?.notificationOccurred(kind);
      else h?.impactOccurred(kind || 'light');
    } catch (_) {}
  };
  let audio;
  function tone(freq = 440, duration = .07, type = 'sine', volume = .028) {
    try {
      audio ||= new (window.AudioContext || window.webkitAudioContext)();
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, audio.currentTime);
      g.gain.setValueAtTime(volume, audio.currentTime);
      g.gain.exponentialRampToValueAtTime(.0001, audio.currentTime + duration);
      o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime + duration + .01);
    } catch (_) {}
  }
  function syncBalance(value) {
    ['arcBal', 'arcBalance'].forEach(id => { const el = $(id); if (el) el.textContent = money(value); });
    const inOverlay = $('arcBal'); if (inOverlay) inOverlay.textContent = money(value);
    const wallet = $('pxWallet'); if (wallet) wallet.textContent = `${money(value)} ₴`;
    const betInput = $('pxBet'); if (betInput) betInput.maxBalance = Number(value || 0);
    window.Arcade?.onTab?.();
  }
  async function readBalance() {
    const s = await api('/api/arcade/state');
    syncBalance(s.balance);
    return s;
  }
  function shell(title, subtitle, body) {
    return `<section class="px-shell px-premium"><header class="px-head"><div><div class="px-kicker">OWERPASS · REAL-TIME ARCADE</div><h2>${title}</h2><p>${subtitle}</p></div><div class="px-real-wallet"><small>ОСНОВНОЙ БАЛАНС</small><b id="pxWallet">Загрузка…</b><span>Баланс магазина · UAH</span></div></header>${body}<div class="px-secure-note"><i></i> Ставка и результат рассчитываются сервером. Анимация не меняет исход раунда.</div></section>`;
  }
  function betPanel() {
    return `<div class="px-bet"><label>Ставка, ₴<input id="pxBet" type="number" inputmode="decimal" min="10" max="10000" step="1" value="50"></label><div class="px-presets"><button type="button" data-bet="50">50</button><button type="button" data-bet="100">100</button><button type="button" data-bet="250">250</button><button type="button" data-bet="500">500</button><button type="button" data-bet="max">MAX</button></div></div>`;
  }
  function bindBet(root) {
    root.addEventListener('click', e => {
      const b = e.target.closest('[data-bet]'); if (!b) return;
      const input = $('pxBet'); if (!input) return;
      if (b.dataset.bet === 'max') input.value = Math.min(10000, Math.floor(Number(input.maxBalance || 10000)));
      else input.value = b.dataset.bet;
      tone(540, .04);
    });
  }
  function getBet() {
    const input = $('pxBet'), value = Number(input?.value);
    if (!Number.isFinite(value) || value < 10 || value > 10000) throw new Error('Ставка должна быть от 10 до 10 000 ₴.');
    return Math.round(value * 100) / 100;
  }
  function canvasFit(canvas) {
    const ctx = canvas.getContext('2d', { alpha: false });
    let w = 0, h = 0, dpr = 1;
    const resize = () => {
      const r = canvas.getBoundingClientRect(); if (!r.width || !r.height) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = r.width; h = r.height;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const observer = new ResizeObserver(resize); observer.observe(canvas); resize();
    return { ctx, get w() { return w; }, get h() { return h; }, destroy() { observer.disconnect(); } };
  }
  function roundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
  }
  function drawCloud(ctx, x, y, scale, alpha = .5) {
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale); ctx.globalAlpha = alpha;
    const g = ctx.createLinearGradient(0, -18, 0, 20); g.addColorStop(0, '#fff'); g.addColorStop(1, '#a9c9dd');
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0, 0, 34, 10, 0, 0, Math.PI * 2); ctx.ellipse(-15, -5, 17, 13, 0, 0, Math.PI * 2); ctx.ellipse(5, -10, 21, 17, 0, 0, Math.PI * 2); ctx.ellipse(22, -4, 16, 12, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }
  function drawCarrier(ctx, x, waterY, scale, detail = 0) {
    ctx.save(); ctx.translate(x, waterY); ctx.scale(scale, scale);
    ctx.fillStyle = '#091725'; ctx.beginPath(); ctx.moveTo(0, 7); ctx.lineTo(170, 7); ctx.lineTo(155, 30); ctx.lineTo(19, 30); ctx.closePath(); ctx.fill();
    const hull = ctx.createLinearGradient(0, 8, 0, 31); hull.addColorStop(0, '#526879'); hull.addColorStop(.38, '#1d3547'); hull.addColorStop(1, '#071421');
    ctx.fillStyle = hull; ctx.beginPath(); ctx.moveTo(5, 7); ctx.lineTo(166, 7); ctx.lineTo(151, 29); ctx.lineTo(20, 29); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#b7c5cb'; ctx.fillRect(20, -1, 128, 10); ctx.fillStyle = '#e0e7e9'; ctx.fillRect(25, -3, 116, 3);
    ctx.fillStyle = '#536b7b'; ctx.fillRect(70, -20, 38, 18); ctx.fillRect(80, -29, 20, 10); ctx.fillRect(76, -22, 5, 7);
    ctx.fillStyle = '#192e3d'; ctx.fillRect(84, -27, 2, 5); ctx.fillRect(92, -27, 2, 5);
    ctx.strokeStyle = '#e4c58d'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(32, 2); ctx.lineTo(137, 2); ctx.stroke();
    ctx.strokeStyle = '#d8e8ed'; ctx.lineWidth = 1; for (let i = 0; i < 7; i++) { ctx.beginPath(); ctx.moveTo(31 + i * 16, -1); ctx.lineTo(31 + i * 16, 4); ctx.stroke(); }
    ctx.fillStyle = '#ffcb70'; ctx.fillRect(12, 13, 4, 3); ctx.fillRect(154, 13, 4, 3);
    ctx.strokeStyle = '#8ba0ac'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(98, -29); ctx.lineTo(98, -39); ctx.moveTo(93, -34); ctx.lineTo(103, -34); ctx.stroke();
    if (detail) { ctx.fillStyle = '#d5e1e7'; ctx.font = 'bold 5px sans-serif'; ctx.fillText('OWERPASS NAVAL', 29, 8); }
    ctx.restore();
  }
  function drawPlane(ctx, x, y, scale, pitch, propAngle, bank = 0) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(bank); ctx.scale(scale, scale);
    const exhaust = ctx.createLinearGradient(-98,0,-18,0); exhaust.addColorStop(0,'rgba(139,205,255,0)'); exhaust.addColorStop(1,'rgba(207,239,255,.62)');
    ctx.fillStyle=exhaust;ctx.beginPath();ctx.moveTo(-98,-3);ctx.quadraticCurveTo(-55,-9,-18,-3);ctx.lineTo(-18,3);ctx.quadraticCurveTo(-55,8,-98,3);ctx.fill();
    ctx.save();ctx.rotate(pitch);
    const red=ctx.createLinearGradient(0,-27,0,27);red.addColorStop(0,'#ff9f83');red.addColorStop(.35,'#e83b36');red.addColorStop(1,'#76182f');
    ctx.lineCap='round';ctx.lineJoin='round';
    // Tailplane and tall rudder.
    ctx.fillStyle='#a92635';ctx.strokeStyle='#ffc0ae';ctx.lineWidth=1.4;
    ctx.beginPath();ctx.moveTo(-30,-1);ctx.lineTo(-48,-19);ctx.lineTo(-17,-11);ctx.lineTo(-8,-3);ctx.closePath();ctx.fill();ctx.stroke();
    ctx.beginPath();ctx.moveTo(-30,2);ctx.lineTo(-46,17);ctx.lineTo(-15,10);ctx.lineTo(-8,3);ctx.closePath();ctx.fill();ctx.stroke();
    ctx.beginPath();ctx.moveTo(-33,0);ctx.lineTo(-29,-25);ctx.lineTo(-13,-15);ctx.lineTo(-8,-3);ctx.lineTo(-8,3);ctx.lineTo(-14,14);ctx.closePath();ctx.fillStyle=red;ctx.fill();ctx.stroke();
    // Two red biplane wings, with small interplane struts.
    ctx.fillStyle='#9f2637';ctx.beginPath();ctx.moveTo(-13,-20);ctx.lineTo(29,-24);ctx.lineTo(39,-20);ctx.lineTo(31,-14);ctx.lineTo(-12,-14);ctx.closePath();ctx.fill();ctx.stroke();
    ctx.fillStyle='#ff967c';ctx.fillRect(-7,-22,35,2);
    ctx.fillStyle='#9c2335';ctx.beginPath();ctx.moveTo(-13,14);ctx.lineTo(31,14);ctx.lineTo(39,20);ctx.lineTo(29,24);ctx.lineTo(-13,20);ctx.closePath();ctx.fill();ctx.stroke();
    ctx.fillStyle='#ff8a73';ctx.fillRect(-6,15,34,2);
    ctx.strokeStyle='#ffd3c7';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(-2,-14);ctx.lineTo(-2,14);ctx.moveTo(23,-14);ctx.lineTo(23,14);ctx.stroke();
    // Fuselage, nose and engine cowling.
    const fus=ctx.createLinearGradient(0,-8,0,9);fus.addColorStop(0,'#ffe2d7');fus.addColorStop(.18,'#f45b4e');fus.addColorStop(.56,'#d52e3e');fus.addColorStop(1,'#641629');
    ctx.beginPath();ctx.moveTo(-39,0);ctx.quadraticCurveTo(-28,-9,13,-7);ctx.quadraticCurveTo(35,-6,46,0);ctx.quadraticCurveTo(34,7,12,8);ctx.quadraticCurveTo(-28,8,-39,0);ctx.fillStyle=fus;ctx.fill();ctx.strokeStyle='#ffc5b4';ctx.lineWidth=1.25;ctx.stroke();
    ctx.fillStyle='#ffcf8a';ctx.beginPath();ctx.ellipse(42,0,5.5,5.5,0,0,Math.PI*2);ctx.fill();
    // Cockpit and pilot silhouette.
    ctx.fillStyle='#93e5ff';ctx.beginPath();ctx.ellipse(12,-4,8.3,3.4,-.1,0,Math.PI*2);ctx.fill();ctx.strokeStyle='#f8ffff';ctx.lineWidth=1;ctx.stroke();
    ctx.fillStyle='#16243c';ctx.beginPath();ctx.arc(10,-8,3.1,0,Math.PI*2);ctx.fill();
    ctx.strokeStyle='rgba(255,229,217,.8)';ctx.lineWidth=.8;ctx.beginPath();ctx.moveTo(-22,-6);ctx.lineTo(-20,6);ctx.moveTo(-7,-7);ctx.lineTo(-6,7);ctx.stroke();
    // Landing gear and wheels.
    ctx.strokeStyle='#1a2737';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(3,7);ctx.lineTo(8,15);ctx.lineTo(20,15);ctx.stroke();
    ctx.fillStyle='#111a2a';ctx.beginPath();ctx.arc(20,15,3.3,0,Math.PI*2);ctx.fill();ctx.strokeStyle='#d3dfe7';ctx.lineWidth=.8;ctx.stroke();
    // Spinning two-blade propeller.
    ctx.translate(48,0);ctx.rotate(propAngle);ctx.strokeStyle='#f3f8ff';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(0,-17);ctx.quadraticCurveTo(4,-3,0,0);ctx.quadraticCurveTo(-4,3,0,17);ctx.stroke();ctx.fillStyle='#fff4e4';ctx.beginPath();ctx.arc(0,0,3.2,0,Math.PI*2);ctx.fill();
    ctx.restore();ctx.restore();
  }
  function drawOcean(ctx, w, h, t, waterY) {
    const sea = ctx.createLinearGradient(0, waterY, 0, h); sea.addColorStop(0, '#0e6783'); sea.addColorStop(.22, '#064a6b'); sea.addColorStop(1, '#041e39');
    ctx.fillStyle = sea; ctx.fillRect(0, waterY, w, h - waterY);
    for (let layer = 0; layer < 9; layer++) {
      const y0 = waterY + layer * 9;
      ctx.beginPath();
      for (let x = 0; x <= w + 8; x += 5) {
        const y = y0 + Math.sin(x * .022 + t * (.0014 + layer * .00008) + layer) * (1.5 + layer * .3) + Math.sin(x * .061 - t * .001 + layer) * 1.1;
        if (!x) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = `rgba(${layer < 3 ? '154,235,244' : '49,155,183'},${.23 - layer * .014})`; ctx.lineWidth = layer < 2 ? 1.6 : .8; ctx.stroke();
    }
    for (let i = 0; i < 28; i++) {
      const x = (i * 67 + t * (.006 + (i % 3) * .002)) % (w + 50), y = waterY + 13 + (i * 29) % Math.max(20, h - waterY - 20);
      ctx.strokeStyle = `rgba(182,244,255,${.12 + .12 * Math.sin(t * .002 + i)})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 8 + i % 12, y - 1); ctx.stroke();
    }
  }
  function createPlaneModel(T, paint = 0xc83a43) {
    const group = new T.Group();
    const bodyMat = new T.MeshStandardMaterial({ color: paint, metalness: .48, roughness: .31 });
    const lightMat = new T.MeshStandardMaterial({ color: 0xffb6a4, metalness: .34, roughness: .28 });
    const darkMat = new T.MeshStandardMaterial({ color: 0x7b1d2a, metalness: .28, roughness: .42 });
    const glass = new T.MeshPhysicalMaterial({ color: 0x8fdcf3, metalness: .38, roughness: .12, clearcoat: 1, transparent: true, opacity: .9 });
    const body = new T.Mesh(new T.CylinderGeometry(.23, .34, 3.25, 16, 1), bodyMat); body.rotation.z = Math.PI / 2; group.add(body);
    const nose = new T.Mesh(new T.ConeGeometry(.25, .75, 16), lightMat); nose.rotation.z = -Math.PI / 2; nose.position.x = 1.9; group.add(nose);
    const tailCone = new T.Mesh(new T.ConeGeometry(.2, .7, 12), darkMat); tailCone.rotation.z = Math.PI / 2; tailCone.position.x = -1.9; group.add(tailCone);
    const upperWing = new T.Mesh(new T.BoxGeometry(1.75, .12, 4.1), bodyMat); upperWing.position.set(-.08,.48,0); group.add(upperWing);
    const lowerWing = new T.Mesh(new T.BoxGeometry(1.55, .12, 3.75), darkMat); lowerWing.position.set(-.12,-.34,0); group.add(lowerWing);
    const wingHighlight = new T.Mesh(new T.BoxGeometry(1.2, .035, 3.2), lightMat); wingHighlight.position.set(.12,.55,0); group.add(wingHighlight);
    const braceMat = new T.MeshStandardMaterial({color:0xffb4a2,metalness:.3,roughness:.42});
    for (const z of [-1.35,1.35]) { const brace = new T.Mesh(new T.CylinderGeometry(.035,.035,.82,8),braceMat); brace.position.set(-.05,.06,z); group.add(brace); }
    const tail = new T.Mesh(new T.BoxGeometry(.82,.1,1.7),darkMat); tail.position.x=-1.45; group.add(tail);
    const fin = new T.Mesh(new T.BoxGeometry(.72,.78,.12),bodyMat); fin.position.set(-1.48,.38,0); group.add(fin);
    const canopy = new T.Mesh(new T.SphereGeometry(.36,16,12),glass); canopy.scale.set(1.5,.48,.78); canopy.position.set(.55,.28,0); group.add(canopy);
    const prop = new T.Group(); prop.position.x = 2.28;
    const bladeMat = new T.MeshStandardMaterial({ color: 0xe8f3f5, metalness: .8, roughness: .2 });
    for (let i=0;i<2;i++) { const blade = new T.Mesh(new T.BoxGeometry(.08,.96,.12),bladeMat); blade.rotation.x = i*Math.PI/2; prop.add(blade); }
    const hub = new T.Mesh(new T.SphereGeometry(.14,12,10),lightMat); prop.add(hub); group.add(prop); group.userData.prop = prop;
    const gearMat = new T.MeshStandardMaterial({ color: 0x1c2c39, metalness: .75, roughness: .3 });
    for (const z of [-.72,.72]) { const strut = new T.Mesh(new T.CylinderGeometry(.035,.045,.58,8),gearMat); strut.position.set(.35,-.38,z); group.add(strut); const wheel = new T.Mesh(new T.TorusGeometry(.14,.045,8,14),gearMat); wheel.position.set(.35,-.67,z); wheel.rotation.y=Math.PI/2; group.add(wheel); }
    group.traverse(o => { if (o.isMesh) { o.castShadow=true; o.receiveShadow=true; } });
    return group;
  }
  function createCarrierModel(T, x) {
    const g = new T.Group(); g.position.x = x;
    const hullMat = new T.MeshStandardMaterial({ color: 0x263b4d, metalness: .68, roughness: .42 });
    const deckMat = new T.MeshStandardMaterial({ color: 0xaebdc4, metalness: .42, roughness: .52 });
    const hull = new T.Mesh(new T.BoxGeometry(8,.8,2.6),hullMat); hull.position.y=.2; g.add(hull);
    const bow = new T.Mesh(new T.ConeGeometry(1.35,2.2,4),hullMat); bow.rotation.z=-Math.PI/2; bow.position.set(4.1,.16,0); g.add(bow);
    const deck = new T.Mesh(new T.BoxGeometry(8.3,.18,2.8),deckMat); deck.position.y=.7; g.add(deck);
    const island = new T.Group(); island.position.set(-1,.8,.25);
    const base = new T.Mesh(new T.BoxGeometry(1.3,1.35,.85),new T.MeshStandardMaterial({color:0x8296a2,metalness:.4,roughness:.55})); base.position.y=.7; island.add(base);
    const bridge = new T.Mesh(new T.BoxGeometry(.85,.35,.72),new T.MeshStandardMaterial({color:0xdce8e9,metalness:.25,roughness:.45})); bridge.position.y=1.55; island.add(bridge);
    const mast = new T.Mesh(new T.CylinderGeometry(.035,.045,.9,8),hullMat); mast.position.set(.12,2.15,0); island.add(mast); g.add(island);
    for(let i=0;i<7;i++){const line=new T.Mesh(new T.BoxGeometry(.025,.015,2.2),new T.MeshBasicMaterial({color:0x283c4d}));line.position.set(-3.1+i,.81,0);g.add(line);}
    g.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;}}); return g;
  }
  function createAvi3D(stage) {
    // Transparent 3D aircraft layer: the Canvas below keeps the ocean, carriers,
    // bonus clouds and rockets, while this layer renders the aircraft itself.
    const T = window.THREE; if (!T || !stage) return null;
    let renderer, observer;
    try {
      renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
      renderer.setSize(stage.clientWidth, stage.clientHeight, false);
      renderer.setClearColor(0x000000, 0);
      renderer.domElement.className = 'px-webgl-layer px-webgl-plane';
      renderer.domElement.style.pointerEvents = 'none';
      stage.appendChild(renderer.domElement);

      const scene = new T.Scene();
      const camera = new T.OrthographicCamera(-stage.clientWidth / 2, stage.clientWidth / 2,
        stage.clientHeight / 2, -stage.clientHeight / 2, .1, 500);
      camera.position.set(0, 0, 100); camera.lookAt(0, 0, 0);
      scene.add(new T.HemisphereLight(0xe9fbff, 0x24364b, 1.7));
      const sun = new T.DirectionalLight(0xffe5d4, 2.35); sun.position.set(-28, 42, 55); scene.add(sun);
      const rim = new T.DirectionalLight(0x54d9f4, 1.35); rim.position.set(30, -18, 28); scene.add(rim);
      const aircraft = createPlaneModel(T, 0xc93643);
      aircraft.scale.setScalar(16.2);
      scene.add(aircraft);
      const shadow = new T.Mesh(new T.CircleGeometry(1, 40), new T.MeshBasicMaterial({
        color: 0x071b2c, transparent: true, opacity: .22, depthWrite: false
      }));
      shadow.scale.set(24, 6, 1); shadow.position.z = -3; scene.add(shadow);
      const engineGlow = new T.Mesh(new T.CircleGeometry(1, 24), new T.MeshBasicMaterial({
        color: 0x79eaff, transparent: true, opacity: .55, depthWrite: false
      }));
      engineGlow.scale.set(9, 2.5, 1); engineGlow.position.z = -1.5; scene.add(engineGlow);

      const resize = () => {
        const w = stage.clientWidth, h = stage.clientHeight; if (!w || !h) return;
        renderer.setSize(w, h, false);
        camera.left = -w / 2; camera.right = w / 2;
        camera.top = h / 2; camera.bottom = -h / 2; camera.updateProjectionMatrix();
      };
      observer = new ResizeObserver(resize); observer.observe(stage);
      return {
        render(state, t) {
          const x = Number(state.x || 0), y = Number(state.y || 0), pitch = Number(state.pitch || 0);
          aircraft.position.set(x - stage.clientWidth / 2, stage.clientHeight / 2 - y, 0);
          aircraft.rotation.set(Math.PI * .34 + Number(state.bank || 0) * .32, 0, -pitch);
          aircraft.userData.prop.rotation.x = t * .07;
          aircraft.scale.setScalar(state.landed ? 15.2 : 16.2);
          const altitude = Math.max(0, Number(state.altitude || 0));
          shadow.position.set(x - stage.clientWidth / 2 + 5, stage.clientHeight / 2 - y - 22 - altitude * .15, -3);
          shadow.material.opacity = Math.max(.07, .23 - altitude * .003);
          shadow.scale.set(24 + altitude * .04, 6 + altitude * .012, 1);
          engineGlow.position.set(x - stage.clientWidth / 2 - 26, stage.clientHeight / 2 - y, -1.5);
          engineGlow.material.opacity = .35 + .18 * (Math.sin(t * .03) + 1) / 2;
          renderer.render(scene, camera);
        },
        destroy() {
          observer?.disconnect();
          scene.traverse(o => {
            if (o.geometry) o.geometry.dispose();
            if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose());
          });
          renderer.dispose(); renderer.domElement.remove();
        }
      };
    } catch (_) { renderer?.domElement?.remove?.(); renderer?.dispose?.(); return null; }
  }
  function createIce3D(stage) {
    const T=window.THREE;if(!T||!stage)return null;let renderer,observer;
    try{
      renderer=new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance'});renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.6));renderer.setSize(stage.clientWidth,stage.clientHeight,false);renderer.shadowMap.enabled=true;renderer.outputColorSpace=T.SRGBColorSpace;renderer.domElement.className='px-webgl-layer px-webgl-ice';stage.appendChild(renderer.domElement);
      const scene=new T.Scene();scene.background=new T.Color(0x0a263d);scene.fog=new T.Fog(0x0b3147,22,58);
      const camera=new T.PerspectiveCamera(42,stage.clientWidth/stage.clientHeight,.1,100);camera.position.set(0,12,24);camera.lookAt(0,2,0);
      scene.add(new T.HemisphereLight(0xc9f8ff,0x18364b,1.45));const moon=new T.DirectionalLight(0xc7efff,1.8);moon.position.set(-7,13,6);moon.castShadow=true;moon.shadow.mapSize.set(1024,1024);scene.add(moon);const auroraLight=new T.PointLight(0x39e8bd,2.2,34);auroraLight.position.set(0,9,-8);scene.add(auroraLight);
      const ground=new T.Mesh(new T.PlaneGeometry(36,28,40,32),new T.MeshPhysicalMaterial({color:0x9bd0e1,metalness:.24,roughness:.19,clearcoat:.8,clearcoatRoughness:.14}));ground.rotation.x=-Math.PI/2;ground.receiveShadow=true;scene.add(ground);
      const crackPts=[];for(let i=0;i<18;i++){const a=i*Math.PI*2/18,r0=3.8+((i*7)%5)*.18,r1=5.4+((i*11)%7)*.36;crackPts.push(new T.Vector3(Math.cos(a)*r0,.025,Math.sin(a)*r0),new T.Vector3(Math.cos(a)*r1,.025,Math.sin(a)*r1));}const cracks=new T.LineSegments(new T.BufferGeometry().setFromPoints(crackPts),new T.LineBasicMaterial({color:0xf1fdff,transparent:true,opacity:.5}));scene.add(cracks);
      const snowCount=180,snowPositions=new Float32Array(snowCount*3);for(let i=0;i<snowCount;i++){snowPositions[i*3]=rand(-16,16);snowPositions[i*3+1]=rand(.5,12);snowPositions[i*3+2]=rand(-12,12);}const snowGeo=new T.BufferGeometry();snowGeo.setAttribute('position',new T.BufferAttribute(snowPositions,3));const snowPoints=new T.Points(snowGeo,new T.PointsMaterial({color:0xf2fdff,size:.075,transparent:true,opacity:.8,sizeAttenuation:true}));scene.add(snowPoints);
      const holeBase=new T.Mesh(new T.CylinderGeometry(3.55,3.65,.35,64),new T.MeshStandardMaterial({color:0xc9f3ff,metalness:.35,roughness:.2}));holeBase.position.y=.08;scene.add(holeBase);
      const water=new T.Mesh(new T.CylinderGeometry(3.25,3.25,.14,64),new T.MeshPhysicalMaterial({color:0x063b5c,metalness:.38,roughness:.12,clearcoat:1,transparent:true,opacity:.96}));water.position.y=.28;scene.add(water);
      const rim=new T.Mesh(new T.TorusGeometry(3.5,.18,10,72),new T.MeshStandardMaterial({color:0xe8fbff,metalness:.45,roughness:.17}));rim.rotation.x=Math.PI/2;rim.position.y=.32;scene.add(rim);
      const rings=[];for(let i=0;i<4;i++){const ring=new T.Mesh(new T.TorusGeometry(1.1+i*.58,.018,6,64),new T.MeshBasicMaterial({color:0x69e7ff,transparent:true,opacity:.38-i*.06}));ring.rotation.x=Math.PI/2;ring.position.y=.39+i*.006;scene.add(ring);rings.push(ring);}
      const fish=new T.Group();const fishMat=new T.MeshPhysicalMaterial({color:0x54b6d8,metalness:.28,roughness:.25,clearcoat:.75});
      const body=new T.Mesh(new T.SphereGeometry(1,32,22),fishMat);body.scale.set(2.05,.62,.68);fish.add(body);
      const tail=new T.Mesh(new T.ConeGeometry(.66,1.18,3),fishMat);tail.rotation.z=Math.PI/2;tail.position.x=-2.35;fish.add(tail);
      const dorsal=new T.Mesh(new T.ConeGeometry(.42,.8,3),fishMat);dorsal.position.set(-.15,.67,0);fish.add(dorsal);
      const finMat=new T.MeshStandardMaterial({color:0x1b668c,metalness:.2,roughness:.35});const fin=new T.Mesh(new T.ConeGeometry(.36,.8,3),finMat);fin.rotation.z=-.9;fin.position.set(.35,-.42,.48);fish.add(fin);
      const eyeMat=new T.MeshStandardMaterial({color:0xf4ffff,roughness:.15});const eye=new T.Mesh(new T.SphereGeometry(.12,12,10),eyeMat);eye.position.set(1.25,.13,.57);fish.add(eye);const pupil=new T.Mesh(new T.SphereGeometry(.055,10,8),new T.MeshBasicMaterial({color:0x071b2b}));pupil.position.set(1.3,.13,.65);fish.add(pupil);fish.position.set(0,3.4,0);fish.visible=false;scene.add(fish);
      const rodMat=new T.MeshStandardMaterial({color:0x986b43,metalness:.25,roughness:.55});const rodCurve=new T.CatmullRomCurve3([new T.Vector3(-7,3,5),new T.Vector3(-6,5,3),new T.Vector3(-4,5.5,1),new T.Vector3(-2.8,4.2,0)]);const rod=new T.Mesh(new T.TubeGeometry(rodCurve,32,.075,8,false),rodMat);scene.add(rod);
      const lineGeo=new T.BufferGeometry().setFromPoints([new T.Vector3(-2.8,4.2,0),new T.Vector3(0,1,0)]);const line=new T.Line(lineGeo,new T.LineBasicMaterial({color:0xeaffff,transparent:true,opacity:.8}));scene.add(line);
      const aurora=[];for(let i=0;i<3;i++){const mat=new T.MeshBasicMaterial({color:[0x38e8b7,0x47b5ed,0x8d75f3][i],transparent:true,opacity:.16,side:T.DoubleSide,depthWrite:false});const ribbon=new T.Mesh(new T.PlaneGeometry(22,3.8,40,8),mat);ribbon.position.set(0,9-i*.7,-12-i);ribbon.rotation.x=-.18+i*.1;scene.add(ribbon);aurora.push(ribbon);}
      const planes=[];for(let i=0;i<5;i++){const p=createPlaneModel(T,i%3===0?0xc83a43:0x2ba77b);p.scale.setScalar(.45);p.visible=false;scene.add(p);planes.push(p);}
      const resize=()=>{const w=stage.clientWidth,h=stage.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();};observer=new ResizeObserver(resize);observer.observe(stage);
      return {render(state,t){
        const active=['fish','flight','settle'].includes(state.phase);renderer.domElement.style.display=active?'block':'none';if(!active)return;
        fish.visible=true;fish.position.y=3.25+Math.sin(state.elapsed*3.1)*.25;fish.rotation.z=Math.sin(state.elapsed*2.2)*.06;fish.scale.setScalar(state.fishScale||1);
        fishMat.color.set(state.fishColor||'#55b8d9');rod.rotation.z=-(state.rodBend||0)*.11;
        rings.forEach((r,i)=>{const s=1+((t*.0005+i*.2)%1)*.3;r.scale.setScalar(s);});water.material.color.setHSL(.55+Math.sin(t*.001)*.012,.78,.18);
        aurora.forEach((r,i)=>{r.position.x=Math.sin(t*.0003+i)*1.4;r.rotation.z=Math.sin(t*.00025+i*2)*.04;});
        const snowPos=snowGeo.attributes.position;for(let i=0;i<snowPos.count;i++){let y=snowPos.getY(i)-.018;if(y<.25)y=12;snowPos.setY(i,y);}snowPos.needsUpdate=true;
        const events=state.events||[];planes.forEach((p,i)=>{const ev=events[i];if(!ev){p.visible=false;return;}const prog=clamp((state.elapsed-(ev.at||0))/.8,0,1);p.visible=state.phase==='flight'&&prog<1;p.position.set(12-prog*24,7+(i%3)*.7,-4+i*1.5);p.rotation.z=0;p.userData.prop.rotation.x=t*.035;});
        camera.position.x=Math.sin(t*.00035)*.35;camera.lookAt(0,2.1,0);renderer.render(scene,camera);
      },destroy(){observer?.disconnect();scene.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material){(Array.isArray(o.material)?o.material:[o.material]).forEach(m=>m.dispose());}});renderer.dispose();renderer.domElement.remove();}};
    }catch(_){renderer?.dispose?.();return null;}
  }

  function aviGame(root) {
    let dead = false, raf = 0, busy = false, running = false, last = 0, elapsed = 0, speed = 1;
    let response = null, events = [], particles = [], processed = 0, selectedAngle = 42, flightAngle = 42;
    let wind = 0, boostOffset = 0, multiplier = 1, crashed = false, crashAt = 0, crashElapsed = 0;
    let landingElapsed = 0, missElapsed = 0, plane = { x: 0, y: 0, pitch: 0, prop: 0 }, bet = 0, shake = 0;
    root.innerHTML = shell('Aviamasters', 'Взлёт с платформы · бонусные облака · ракеты · посадка на авианосец', `
      <div class="px-speed"><span>СКОРОСТЬ АНИМАЦИИ</span>${[['0.65','Медленно'],['1','Норма'],['1.5','Быстро'],['2','Турбо']].map(([v,n]) => `<button type="button" data-speed="${v}" class="${v === '1' ? 'active' : ''}">${n} <b>${v}×</b></button>`).join('')}</div>
      <div class="avi-angle-panel"><div class="avi-angle-head"><label for="aviAngle">УГОЛ ВЗЛЁТА САМОЛЁТА</label><b><span id="aviAngleValue">42</span>°</b></div><input id="aviAngle" type="range" min="15" max="75" step="1" value="42"><div class="avi-angle-scale"><span>15° · ПОЛОГИЙ</span><span>45° · СРЕДНИЙ</span><span>75° · КРУТОЙ</span></div><small id="aviAngleHint">Выбери наклон до запуска. Для посадки нужно попасть в коридор ±6° с учётом ветра.</small></div>
      <div class="px-flight px-flight-real avi-flight-scene"><canvas id="aviCanvas" aria-label="Красный биплан взлетает с авианосца, собирает бонусные облака и пытается сесть на посадочную платформу"></canvas>
        <div class="px-flight-hud"><div><small>ВЫСОТА</small><b id="aviAlt">0 м</b></div><div><small>РАССТОЯНИЕ</small><b id="aviDist">0%</b></div><div><small>МНОЖИТЕЛЬ</small><b id="aviCounter">—</b></div></div>
        <div class="avi-wind" id="aviWind">ВЕТЕР · ОЖИДАНИЕ</div>
        <div class="avi-launch-wrap"><button class="avi-launch-button" id="aviPlay" type="button" aria-label="Запустить самолёт"><span class="avi-play-icon">▶</span><small>ВЗЛЁТ</small></button></div>
        <div class="px-flight-msg" id="aviMsg">Самолёт стоит на стартовой платформе. Выбери угол и ставку.</div>
      </div>${betPanel()}<div class="px-log" id="aviLog">Облака дают ×2, ×5 и бонусы +2, +5. Столкновение с ракетой обрывает полёт. Без ракеты самолёт планирует к посадочной палубе: точная посадка — выигрыш, промах — проигрыш.</div>`);
    const canvas = $('aviCanvas'), fit = canvasFit(canvas), ctx = fit.ctx;
    const plane3D = createAvi3D(root.querySelector('.avi-flight-scene'));
    window.gsap?.from(root.querySelector('.px-shell'), { opacity: 0, y: 16, duration: .45, ease: 'power2.out' });
    let w = fit.w, h = fit.h;
    const flightDuration = reduced ? 3.8 : 6.6;
    const peakFor = a => clamp(.62 * Math.tan(a * Math.PI / 180) / Math.PI, .08, .40);
    const driftFor = (a, windDeg) => clamp((a - 42 - windDeg) / 45 * .20, -.22, .22);
    const pathY = (p, a = flightAngle, windDeg = wind, lift = boostOffset) => {
      p = clamp(p, 0, 1);
      return .745 - peakFor(a) * Math.sin(Math.PI * p) + driftFor(a, windDeg) * p * p + lift;
    };
    const xAt = p => w * .15 + clamp(p, 0, 1) * (w * .70);
    function addBurst(x, y, color, count = 18, power = 1) {
      if (reduced) return;
      for (let i = 0; i < count; i++) particles.push({x, y, vx: rand(-125,125)*power, vy: rand(-135,70)*power,
        life: rand(.42,1.05), max: 1.05, color, size: rand(1.5,4.2)});
    }
    function drawBonusCloud(x, y, label, t, active, collected) {
    ctx.save(); ctx.translate(x, y);
    const pulse = 1 + Math.sin(t * .006 + x) * .055;
    ctx.scale(pulse, pulse);
    const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 42);
    glow.addColorStop(0, active ? 'rgba(117,255,231,.58)' : 'rgba(71,169,255,.48)');
    glow.addColorStop(.55, active ? 'rgba(57,211,255,.20)' : 'rgba(38,123,255,.18)');
    glow.addColorStop(1, 'rgba(32,101,255,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(0,0,43,0,Math.PI*2); ctx.fill();
    ctx.shadowColor = active ? '#79ffe0' : '#3eabff'; ctx.shadowBlur = active ? 30 : 18;
    ctx.strokeStyle = active ? 'rgba(136,255,229,.72)' : 'rgba(92,184,255,.62)'; ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i=0;i<24;i++) { const a=i*Math.PI/12, r=i%2?27:37; const xx=Math.cos(a)*r, yy=Math.sin(a)*r; if(!i)ctx.moveTo(xx,yy);else ctx.lineTo(xx,yy); }
    ctx.closePath(); ctx.stroke(); ctx.shadowBlur = 0;
    ctx.font = '1000 27px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(4,16,57,.82)'; ctx.strokeText(label,0,1);
    ctx.fillStyle = '#f8fdff'; ctx.shadowColor = '#8adfff'; ctx.shadowBlur = 13; ctx.fillText(label,0,1);
    if (collected) { ctx.strokeStyle = '#baffdf'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0,0,43+Math.sin(t*.02)*4,0,Math.PI*2); ctx.stroke(); }
    ctx.restore();
  }
  function drawRocket(x, y, t, active, hit) {
      ctx.save(); ctx.translate(x,y); ctx.rotate(.13 + Math.sin(t*.003+x)*.035);
      ctx.shadowColor = '#ff425e'; ctx.shadowBlur = active ? 26 : 14;
      const trail = ctx.createLinearGradient(-54,0,-5,0); trail.addColorStop(0,'rgba(255,65,82,0)'); trail.addColorStop(1,'rgba(255,111,76,.85)');
      ctx.fillStyle = trail; ctx.beginPath(); ctx.moveTo(-60,-5); ctx.quadraticCurveTo(-30,-10,-10,-4); ctx.lineTo(-10,4); ctx.quadraticCurveTo(-38,9,-60,5); ctx.fill();
      const body = ctx.createLinearGradient(0,-9,0,9); body.addColorStop(0,'#ffe4df'); body.addColorStop(.3,'#ff6571'); body.addColorStop(1,'#821b35');
      ctx.fillStyle = body; ctx.beginPath(); ctx.moveTo(-17,-7); ctx.lineTo(12,-7); ctx.lineTo(27,0); ctx.lineTo(12,7); ctx.lineTo(-17,7); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#9a2036'; ctx.beginPath(); ctx.moveTo(-9,-6); ctx.lineTo(-24,-15); ctx.lineTo(-18,-3); ctx.lineTo(-18,3); ctx.lineTo(-24,15); ctx.lineTo(-9,6); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(4,0,3,0,Math.PI*2); ctx.fill();
      ctx.fillStyle = '#ffb54c'; ctx.beginPath(); ctx.moveTo(-18,-3); ctx.lineTo(-34,0); ctx.lineTo(-18,3); ctx.fill();
      ctx.restore();
    }
    function drawDeckDetails(x, y, width) {
      ctx.save(); ctx.strokeStyle = 'rgba(245,250,255,.85)'; ctx.lineWidth = 1.4;
      for (let i=0;i<4;i++) { const xx=x+10+i*width/4; ctx.beginPath(); ctx.moveTo(xx,y-2); ctx.lineTo(xx+5,y+2); ctx.stroke(); }
      ctx.strokeStyle = 'rgba(255,205,112,.85)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x+14,y-7); ctx.lineTo(x+width-13,y-7); ctx.stroke();
      ctx.restore();
    }
    function paintBackground(t) {
      const sky = ctx.createLinearGradient(0,0,0,h); sky.addColorStop(0,'#172267'); sky.addColorStop(.5,'#202f7f'); sky.addColorStop(1,'#1e3c8a');
      ctx.fillStyle = sky; ctx.fillRect(0,0,w,h);
      const blueGlow = ctx.createRadialGradient(w*.52,h*.42,8,w*.52,h*.42,h*.76); blueGlow.addColorStop(0,'rgba(71,111,226,.18)'); blueGlow.addColorStop(1,'rgba(14,25,91,0)'); ctx.fillStyle=blueGlow;ctx.fillRect(0,0,w,h*.88);
      // The original arcade uses a deep-blue sky, not a realistic daylight gradient.
      for(let i=0;i<5;i++){const yy=h*(.25+i*.085);ctx.save();ctx.globalAlpha=.07+(i%2)*.025;ctx.shadowColor='#6eaaff';ctx.shadowBlur=12;ctx.strokeStyle='#91b9ff';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(-15,yy+Math.sin(t*.001+i)*3);ctx.bezierCurveTo(w*.22,yy-7,w*.42,yy+6,w*.62,yy+1);ctx.stroke();ctx.restore();}
      // Subtle AVIA MASTERS-style winged watermark.
      ctx.save();ctx.translate(w*.5,h*.105);ctx.globalAlpha=.15;ctx.fillStyle='#a9c8ff';
      for(let i=0;i<5;i++){ctx.fillRect(-126-i*3,-15+i*5,40+i*9,2);ctx.fillRect(86-i*6,-15+i*5,40+i*9,2);}
      ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='1000 25px system-ui';ctx.fillText('AVIA',0,-2);ctx.font='900 12px system-ui';ctx.fillText('MASTERS',0,18);ctx.restore();
      // Far-off clouds and a low sea silhouette keep the focus on the plane.
      for(let i=0;i<6;i++) drawCloud(ctx,((i*131-t*(.006+i*.0004))%(w+180)+w+180)%(w+180)-60,h*(.32+(i%4)*.09),.32+(i%3)*.12,.08+(i%2)*.045);
      ctx.fillStyle='rgba(8,22,79,.35)';ctx.beginPath();ctx.moveTo(0,h*.72);ctx.quadraticCurveTo(w*.18,h*.67,w*.34,h*.72);ctx.quadraticCurveTo(w*.58,h*.68,w*.78,h*.73);ctx.lineTo(w,h*.71);ctx.lineTo(w,h*.82);ctx.lineTo(0,h*.82);ctx.fill();
      const waterY=h*.80; drawOcean(ctx,w,h,t,waterY);
      ctx.fillStyle='rgba(112,162,255,.17)';ctx.fillRect(0,waterY-5,w,11);
      // Start and landing decks are visible as platforms at the bottom corners.
      drawCarrier(ctx,4,waterY-4,.67,1); drawCarrier(ctx,w-118,waterY-4,.67,1);
      drawDeckDetails(20,waterY-5,100); drawDeckDetails(w-105,waterY-5,100);
      for(let i=0;i<6;i++){ctx.fillStyle=i%2?'#6ef4e1':'#ffe1a1';ctx.globalAlpha=.48+.35*Math.sin(t*.005+i);ctx.beginPath();ctx.arc(w-113+i*16,waterY-9,1.8,0,Math.PI*2);ctx.fill();}ctx.globalAlpha=1;
      return waterY;
    }
    function paint(t) {
      w=fit.w;h=fit.h;if(!w||!h)return;
      ctx.save();
      if(shake>0){ctx.translate(rand(-shake,shake),rand(-shake,shake));shake*=.84;if(shake<.3)shake=0;}
      const waterY=paintBackground(t), p=running?clamp(elapsed/flightDuration,0,1):0;
      const x0=xAt(0), x1=xAt(1), deckY=waterY-13;
      let px=xAt(p), py=pathY(p, flightAngle, wind, boostOffset)*h;
      if(!running){py=deckY;}
      else if(crashed){const fall=elapsed-crashElapsed;px=xAt(crashAt)+Math.min(w*.12,fall*34);py=pathY(crashAt,flightAngle,wind,boostOffset)*h+fall*fall*h*.20;}
      else if(response?.result?.landed && p>.84){const settle=clamp((p-.84)/.16,0,1);py += (deckY-py)*settle;}
      else if(p>=1 && !response?.result?.landed){const miss=p-1;py += missElapsed*missElapsed*h*.22;px+=missElapsed*18;}
      // Planned trajectory preview while waiting for the player.
      if(!running&&!response){ctx.save();ctx.setLineDash([5,6]);ctx.strokeStyle='rgba(224,250,255,.58)';ctx.lineWidth=2;ctx.beginPath();for(let i=0;i<=50;i++){const q=i/50,x=x0+q*(x1-x0),y=pathY(q,selectedAngle,0,0)*h;if(!i)ctx.moveTo(x,y);else ctx.lineTo(x,y);}ctx.stroke();ctx.setLineDash([]);ctx.restore();}
      // Bonus items and rockets are positioned on the server-decided route.
      if(response){events.forEach((ev,i)=>{const ex=x0+ev.at*(x1-x0),ey=ev.y*h,done=i<processed;
        if(ev.kind==='rocket')drawRocket(ex,ey,t,Math.abs(p-ev.at)<.10,done&&ev.hit);
        else drawBonusCloud(ex,ey,`${ev.kind==='multi'?'×':'+'}${ev.value}`,t,Math.abs(p-ev.at)<.10,done&&ev.hit);
      });}
      // Plane vapour trail.
      ctx.strokeStyle='rgba(245,252,255,.58)';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(px-30,py+4);ctx.quadraticCurveTo(px-68,py+13,px-98,py+7);ctx.stroke();
      const before=pathY(Math.max(0,p-.012),running?flightAngle:selectedAngle,running?wind:0,boostOffset), after=pathY(Math.min(1,p+.012),running?flightAngle:selectedAngle,running?wind:0,boostOffset);
      let pitch=Math.atan2((after-before)*h,Math.max(1,(x1-x0)*.024));
      if(crashed)pitch=Math.min(.55,pitch+(elapsed-crashElapsed)*.45);
      if(!running)pitch=0;
      plane={x:px,y:py,pitch,prop:t*.035};
      const bank = crashed ? -.12 : clamp(-pitch*.25,-.12,.12);
      if (plane3D) plane3D.render({ x:px, y:py, pitch, bank, altitude:Math.max(0,waterY-py), landed:!!response?.result?.landed && p>.84 }, t);
      else drawPlane(ctx,px,py,.88,pitch,t*.04,bank);
      // Sparks, water spray and smoke.
      particles=particles.filter(q=>q.life>0);
      particles.forEach(q=>{q.x+=q.vx*.016;q.y+=q.vy*.016;q.vy+=42*.016;q.life-=.016;ctx.globalAlpha=clamp(q.life/q.max,0,1);ctx.fillStyle=q.color;ctx.beginPath();ctx.arc(q.x,q.y,q.size,0,Math.PI*2);ctx.fill();});ctx.globalAlpha=1;
      if(!running&&!response){ctx.fillStyle='rgba(8,28,47,.78)';ctx.font='800 9px system-ui';ctx.textAlign='center';ctx.fillText('СТАРТ',x0,waterY-31);ctx.fillText('ПОСАДОЧНАЯ ПАЛУБА',x1,waterY-31);}
      ctx.restore();
      $('aviAlt').textContent=`${Math.max(0,Math.round((waterY-py)*2.2))} м`;
      $('aviDist').textContent=`${Math.round(p*100)}%`;
      $('aviCounter').textContent=`${multiplier.toFixed(2)}×`;
    }
    function applyEvent(ev) {
      const px=plane.x,py=plane.y;
      if(!ev.hit)return;
      if(ev.kind==='rocket'){
        crashed=true;crashAt=ev.at;crashElapsed=elapsed;shake=9;addBurst(px,py,'#ff6a67',36,1.25);addBurst(px,py,'#ffce85',20,.8);
        $('aviLog').textContent='ПОПАДАНИЕ РАКЕТЫ! Самолёт потерял управление и падает в океан.';
        $('aviMsg').textContent='РАКЕТА · КРИТИЧЕСКОЕ ПОВРЕЖДЕНИЕ';$('aviMsg').classList.add('bad');tone(85,.45,'sawtooth',.075);haptic('heavy');
      } else {
        boostOffset-=.026;
        if(ev.kind==='multi')multiplier=Math.min(5,multiplier*ev.value);
        else multiplier=Math.min(5,multiplier+ev.value/100);
        addBurst(px,py,'#8cffcf',20,.75);
        $('aviLog').textContent=ev.kind==='multi'?`БОНУСНОЕ ОБЛАКО ×${ev.value}! Самолёт получил импульс и прибавил высоту.`:`ВОЗДУШНЫЙ БОНУС +${ev.value}! Дополнительный импульс подъёмной силы.`;
        $('aviMsg').textContent=`БОНУС СОБРАН · ${ev.kind==='multi'?'×'+ev.value:'+'+ev.value}`;tone(650+ev.value*22,.12,'triangle',.055);haptic('light');
      }
    }
    function resetFlight(r) {
      response=r;events=r.result?.events||[];processed=0;particles=[];elapsed=0;last=0;boostOffset=0;crashed=false;crashAt=0;crashElapsed=0;landingElapsed=0;missElapsed=0;
      wind=Number(r.result?.wind||0);flightAngle=Number(r.result?.angle||selectedAngle);multiplier=1;
      running=true;$('aviAngle').disabled=true;$('aviPlay').disabled=true;$('aviPlay').innerHTML='<span class="avi-play-icon">✈</span><small>ПОЛЁТ ИДЁТ</small>';
      $('aviWind').textContent=`ВЕТЕР · ${wind>=0?'+':''}${wind.toFixed(1)}°`;
      $('aviMsg').className='px-flight-msg';$('aviMsg').textContent=`РАЗГОН · УГОЛ ${flightAngle}° · ВЕТЕР ${wind>=0?'+':''}${wind.toFixed(1)}°`;
      $('aviLog').textContent=`Раунд #${r.round_id||'—'} · траектория зафиксирована · хэш ${String(r.hash||'').slice(0,16)}…`;
      $('aviCounter').textContent=`${multiplier.toFixed(2)}×`;tone(245,.22,'sawtooth',.045);haptic('medium');
    }
    function finish() {
      running=false;$('aviAngle').disabled=false;
      const landed=!!response?.result?.landed,payout=Number(response?.payout||0);
      if(landed){
        $('aviMsg').textContent=`ПОСАДКА УСПЕШНА · ВЫПЛАТА ${money(payout)} ₴`;$('aviMsg').classList.add('good');
        $('aviLog').textContent=`Самолёт коснулся палубы. Бонусный множитель ×${Number(response.multiplier||0).toFixed(2)} · выплата ${money(payout)} ₴.`;
        addBurst(plane.x,plane.y+6,'#dffff4',34,1.0);tone(890,.28,'triangle',.065);haptic('success');
      }else{
        const why=response?.result?.crashed?'Самолёт сбила ракета.':'Самолёт не попал в посадочную зону и ушёл в воду.';
        $('aviMsg').textContent=response?.result?.crashed?'САМОЛЁТ СБИТ · РАУНД ЗАВЕРШЁН':`ПРОМАХ · −${money(bet)} ₴`;$('aviMsg').classList.add('bad');$('aviLog').textContent=why;
        addBurst(plane.x,Math.min(h*.83,plane.y+12),'#ff805e',26,1.0);tone(112,.32,'sawtooth',.06);haptic('error');
      }
      $('aviCounter').textContent=`${Number(response?.multiplier||0).toFixed(2)}×`;$('aviPlay').disabled=false;$('aviPlay').innerHTML='<span class="avi-play-icon">↻</span><small>ЕЩЁ РАЗ</small>';syncBalance(response.balance);
    }
    function frame(ts) {
      if(dead)return;raf=requestAnimationFrame(frame);if(!last)last=ts;
      const dt=Math.min(.04,(ts-last)/1000)*speed;last=ts;
      if(running){
        elapsed+=dt;
        const progress=clamp(elapsed/flightDuration,0,1);
        while(processed<events.length && progress>=events[processed].at){applyEvent(events[processed++]);if(crashed)break;}
        boostOffset*=Math.exp(-dt*.58);
        if(crashed){if(elapsed-crashElapsed>1.75)finish();}
        else if(progress>=1){
          if(response?.result?.landed){landingElapsed+=dt;if(landingElapsed>.8)finish();}
          else{missElapsed+=dt;if(missElapsed>1.28)finish();}
        }
      }
      paint(ts);
    }
    async function play() {
      if(busy||running)return;
      try{bet=getBet();}catch(e){$('aviMsg').textContent=e.message;return;}
      busy=true;$('aviPlay').disabled=true;$('aviMsg').className='px-flight-msg';$('aviMsg').textContent='Фиксируем угол и ставку…';
      try{const r=await postRound('avi',bet,{angle:selectedAngle});resetFlight(r);}
      catch(e){$('aviMsg').textContent=e.message;$('aviPlay').disabled=false;}
      finally{busy=false;}
    }
    $('aviPlay').onclick=play;
    $('aviAngle').addEventListener('input',e=>{
      selectedAngle=Number(e.target.value);$('aviAngleValue').textContent=selectedAngle;
      $('aviAngleHint').textContent=selectedAngle<30?'Пологий разгон: ниже вершина траектории.':selectedAngle>55?'Крутой набор высоты: дальше будет более резкое снижение.':'Средний угол: сбалансированный набор высоты и планирование. Посадка требует точности ±6°.';
    });
    root.querySelectorAll('[data-speed]').forEach(b=>b.onclick=()=>{speed=Number(b.dataset.speed);root.querySelectorAll('[data-speed]').forEach(x=>x.classList.toggle('active',x===b));tone(480,.04);});
    bindBet(root);
    readBalance().then(s=>{$('pxWallet').textContent=`${money(s.balance)} ₴`;const input=$('pxBet');input.maxBalance=s.balance;}).catch(e=>{$('pxWallet').textContent='Недоступен';$('aviMsg').textContent=e.message;});
    raf=requestAnimationFrame(frame);
    return {destroy(){dead=true;cancelAnimationFrame(raf);fit.destroy();plane3D?.destroy();},danger:()=>busy||running};
  }
  // Realistic cold-water palette and volumetric fish model.
  function drawFish(ctx, x, y, color, scale, tailWave = 0) {
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
    ctx.shadowColor = color; ctx.shadowBlur = 16;
    ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(-49, 0); ctx.quadraticCurveTo(-31, -26, 8, -23); ctx.quadraticCurveTo(31, -20, 44, 0); ctx.quadraticCurveTo(25, 23, 4, 23); ctx.quadraticCurveTo(-31, 25, -49, 0); ctx.fill(); ctx.shadowBlur = 0;
    const body = ctx.createLinearGradient(0, -25, 0, 25); body.addColorStop(0, '#effcff'); body.addColorStop(.22, color); body.addColorStop(.7, color); body.addColorStop(1, '#132f4b');
    ctx.fillStyle = body; ctx.beginPath(); ctx.moveTo(-49, 0); ctx.quadraticCurveTo(-31, -26, 8, -23); ctx.quadraticCurveTo(31, -20, 44, 0); ctx.quadraticCurveTo(25, 23, 4, 23); ctx.quadraticCurveTo(-31, 25, -49, 0); ctx.fill();
    ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(-43, 0); ctx.lineTo(-68, -20 + tailWave); ctx.quadraticCurveTo(-63, 0, -68, 20 + tailWave); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(8,35,57,.52)'; ctx.beginPath(); ctx.moveTo(-3, -18); ctx.lineTo(8, -34); ctx.lineTo(18, -18); ctx.fill(); ctx.beginPath(); ctx.moveTo(5, 18); ctx.lineTo(17, 31); ctx.lineTo(25, 17); ctx.fill();
    ctx.strokeStyle = 'rgba(220,248,255,.62)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(-1, 0, 22, -.9, .9); ctx.stroke();
    for (let row = 0; row < 3; row++) for (let col = 0; col < 5; col++) { ctx.fillStyle = `rgba(230,250,255,${.18 + row * .035})`; ctx.beginPath(); ctx.arc(-25 + col * 11 + (row % 2) * 4, -11 + row * 10, 1.25, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = '#f7ffff'; ctx.beginPath(); ctx.arc(28, -5, 4.6, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#071b2a'; ctx.beginPath(); ctx.arc(29, -5, 2.3, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(36, 4); ctx.quadraticCurveTo(30, 12, 22, 13); ctx.stroke(); ctx.restore();
  }
  function drawAurora(ctx, w, h, t) {
    const bg = ctx.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, '#06152b'); bg.addColorStop(.5, '#0b3450'); bg.addColorStop(1, '#c3e4ee'); ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    for (let band = 0; band < 4; band++) {
      ctx.beginPath();
      for (let x = 0; x <= w + 4; x += 4) { const y = h * (.12 + band * .07) + Math.sin(x * .012 + t * .00045 + band) * 15 + Math.sin(x * .027 - t * .00022) * 7; if (!x) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
      ctx.strokeStyle = `rgba(${band % 2 ? '67,239,193' : '65,164,255'},${.18 + band * .025})`; ctx.lineWidth = 16 + band * 4; ctx.shadowColor = '#54e8d1'; ctx.shadowBlur = 22; ctx.stroke(); ctx.shadowBlur = 0;
    }
    const haze = ctx.createLinearGradient(0, h * .48, 0, h * .8); haze.addColorStop(0, 'rgba(221,244,251,0)'); haze.addColorStop(1, 'rgba(227,246,251,.88)'); ctx.fillStyle = haze; ctx.fillRect(0, h * .48, w, h * .52);
  }
  function iceGame(root) {
    let dead = false, raf = 0, busy = false, phase = 'idle', selected = 50, bet = 0, angle = 0, startAngle = 0, targetAngle = 0, spinTime = 0, response = null, elapsed = 0, last = 0, events = [], eventDone = new Set(), fishX = 0, fishColor = '#5eb9ed', fishScale = 1, fishFloat = 0, splashes = [], snow = [], rodBend = 0, visualMult = 0;
    const segments = Array.from({ length: 53 }, (_, i) => ({ type: i < 40 ? 'leaf' : i < 47 ? 'blue' : i < 51 ? 'orange' : 'red', boost: 1 }));
    root.innerHTML = shell('Ice Fishing', 'Арктическая рыбалка · прорубь · подводный вылов · авиасцена', `<div class="px-ice-scene px-ice-real"><canvas id="iceCanvas" aria-label="Арктическая сцена Ice Fishing"></canvas><div class="px-ice-hud"><span id="icePhase">ГОТОВНОСТЬ К РАУНДУ</span><b id="iceMult">— ×</b></div><div class="px-ice-caption" id="iceCaption">Выбери ставку и запусти колесо</div></div><div class="px-wheel-legend"><span><i class="leaf"></i> Leaf · 40</span><span><i class="blue"></i> Lil’ Blues · 7</span><span><i class="orange"></i> Big Oranges · 4</span><span><i class="red"></i> Huge Reds · 2</span></div><div class="px-chip-row"><span>СТАВКА</span>${[50,100,250,500,1000].map(v => `<button type="button" data-chip="${v}" class="${v === 50 ? 'active' : ''}">${v} ₴</button>`).join('')}</div>${betPanel()}<button class="px-primary" id="icePlay">❄ ЗАПУСТИТЬ КОЛЕСО</button><div class="px-log" id="iceLog">Результат фиксируется сервером. Колесо, вылов и самолёты показывают уже рассчитанный исход.</div>`);
    const canvas = $('iceCanvas'), fit = canvasFit(canvas), ctx = fit.ctx;
    const webgl = createIce3D(root.querySelector('.px-ice-scene'));
    window.gsap?.from(root.querySelector('.px-shell'), { opacity: 0, y: 16, duration: .45, ease: 'power2.out' });
    let w = fit.w, h = fit.h;
    function wheelSector(i) { return segments[(i + 53) % 53]; }
    function drawWheel(t) {
      const cx = w / 2, cy = h * .52, r = Math.min(w * .36, h * .43);
      const glow = ctx.createRadialGradient(cx, cy, r * .5, cx, cy, r * 1.2); glow.addColorStop(0, 'rgba(120,234,255,.04)'); glow.addColorStop(1, 'rgba(84,202,242,0)'); ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(angle);
      segments.forEach((s, i) => {
        const a = i * Math.PI * 2 / 53 - Math.PI / 2, b = (i + 1) * Math.PI * 2 / 53 - Math.PI / 2;
        const colors = s.type === 'leaf' ? ['#247f83','#42c8b7'] : s.type === 'blue' ? ['#1766a4','#4bb7e8'] : s.type === 'orange' ? ['#a95c29','#f5a24e'] : ['#8c263a','#f25465'];
        const g = ctx.createRadialGradient(0, 0, r * .18, 0, 0, r); g.addColorStop(0, colors[1]); g.addColorStop(1, colors[0]);
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, r, a, b); ctx.closePath(); ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = 'rgba(226,250,255,.6)'; ctx.lineWidth = .9; ctx.stroke();
        const mid = (a + b) / 2; ctx.save(); ctx.rotate(mid); ctx.translate(r * .73, 0); ctx.rotate(Math.PI / 2); ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.font = '900 7px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(s.type === 'leaf' ? (i % 2 ? 'L1' : 'L2') : s.type === 'blue' ? 'B' : s.type === 'orange' ? 'O' : 'R', 0, 0); ctx.restore();
      });
      ctx.beginPath(); ctx.arc(0, 0, r * .2, 0, Math.PI * 2); const hub = ctx.createLinearGradient(-r * .2, -r * .2, r * .2, r * .2); hub.addColorStop(0, '#f4ffff'); hub.addColorStop(.45, '#8bd9ed'); hub.addColorStop(1, '#2b698a'); ctx.fillStyle = hub; ctx.fill(); ctx.strokeStyle = '#e5fcff'; ctx.lineWidth = 3; ctx.stroke();
      ctx.restore();
      // Steel flapper and spring mount.
      ctx.save(); ctx.translate(cx, cy - r - 5); const flap = phase === 'spin' ? Math.sin(t * .04) * .18 : Math.sin(t * .002) * .025; ctx.rotate(flap);
      ctx.fillStyle = '#263d4e'; roundedRect(ctx, -5, -20, 10, 27, 4); ctx.fill(); ctx.fillStyle = '#d4f6ff'; roundedRect(ctx, -3, -17, 6, 21, 3); ctx.fill(); ctx.strokeStyle = '#f4ffff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-12, -19); ctx.lineTo(0, 5); ctx.lineTo(12, -19); ctx.stroke(); ctx.restore();
    }
    function drawIceWorld(t) {
      drawAurora(ctx, w, h, t);
      // Distant snowy ridges.
      for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.moveTo(0, h * (.57 + i * .025)); for (let x = 0; x <= w + 10; x += 10) ctx.lineTo(x, h * (.52 + i * .035) + Math.sin(x * .018 + i * 3) * (8 + i * 2)); ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath(); ctx.fillStyle = ['#d4eaf1','#b9d7e4','#91b7c9','#5b849b'][i]; ctx.globalAlpha = .28 + i * .13; ctx.fill(); } ctx.globalAlpha = 1;
      // Ice shelf with translucent strata and radial cracks.
      const ice = ctx.createLinearGradient(0, h * .62, 0, h); ice.addColorStop(0, '#eafaff'); ice.addColorStop(.3, '#b6e1f0'); ice.addColorStop(.65, '#6ca4bc'); ice.addColorStop(1, '#244e6b'); ctx.fillStyle = ice; ctx.fillRect(0, h * .62, w, h * .38);
      for (let i = 0; i < 12; i++) { const x = (i * 71 + 19) % w, y = h * (.67 + (i % 4) * .07); ctx.strokeStyle = `rgba(255,255,255,${.16 + (i % 3) * .08})`; ctx.lineWidth = .8; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (i % 2 ? 28 : -25), y + 8); ctx.lineTo(x + (i % 3) * 13, y + 22); ctx.stroke(); }
      // Hole rim, depth, water reflections.
      const hx = w * .52, hy = h * .82;
      ctx.save(); ctx.shadowColor = '#66e6ff'; ctx.shadowBlur = 22; ctx.fillStyle = '#dff8ff'; ctx.beginPath(); ctx.ellipse(hx, hy, 86, 26, -.03, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
      const hole = ctx.createRadialGradient(hx, hy - 5, 5, hx, hy, 88); hole.addColorStop(0, '#06192d'); hole.addColorStop(.55, '#073d5d'); hole.addColorStop(1, '#1d6e8b'); ctx.fillStyle = hole; ctx.beginPath(); ctx.ellipse(hx, hy, 75, 18, -.03, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(235,253,255,.9)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(hx, hy, 83, 23, -.03, 0, Math.PI * 2); ctx.stroke();
      for (let i = 0; i < 5; i++) { ctx.strokeStyle = `rgba(90,226,255,${.13 + i * .035})`; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.ellipse(hx, hy, 22 + i * 12 + Math.sin(t * .003 + i) * 2, 5 + i * 3, -.03, 0, Math.PI * 2); ctx.stroke(); }
      ctx.restore();
      // Rod, reel and flexible line.
      const rodBaseX = w * .16, rodBaseY = h * .7, rodTipX = w * .48, rodTipY = h * (.42 + rodBend * .12);
      ctx.strokeStyle = '#332d2c'; ctx.lineWidth = 7; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(rodBaseX, rodBaseY + 25); ctx.quadraticCurveTo(w * .22, h * .5, rodTipX, rodTipY); ctx.stroke();
      ctx.strokeStyle = '#c18d5d'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(rodBaseX, rodBaseY + 25); ctx.quadraticCurveTo(w * .22, h * .5, rodTipX, rodTipY); ctx.stroke();
      ctx.fillStyle = '#293f52'; roundedRect(ctx, rodBaseX - 9, rodBaseY + 10, 21, 37, 6); ctx.fill(); ctx.fillStyle = '#a7d7e6'; ctx.fillRect(rodBaseX - 4, rodBaseY + 18, 12, 3);
      ctx.strokeStyle = 'rgba(242,255,255,.9)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(rodTipX, rodTipY); ctx.quadraticCurveTo(w * .54, h * .58, hx + 2, hy - 4); ctx.stroke();
      if (phase === 'fish' || phase === 'flight' || phase === 'settle') {
        const fy = h * (.5 - .08 * Math.sin(fishFloat)); drawFish(ctx, fishX || hx, fy, fishColor, fishScale, Math.sin(t * .016) * 3);
        ctx.save(); ctx.shadowColor = '#a9f4ff'; ctx.shadowBlur = 18; ctx.fillStyle = '#fff'; ctx.font = '1000 24px system-ui'; ctx.textAlign = 'center'; ctx.fillText(`${visualMult.toFixed(2)}×`, fishX || hx, fy - 47); ctx.restore();
      }
      // Snow flakes.
      if (!snow.length) for (let i = 0; i < 44; i++) snow.push({ x: rand(0,w), y: rand(0,h), r: rand(.5,1.7), v: rand(12,35) });
      snow.forEach(p => { p.y += p.v * .016; p.x += Math.sin(t * .001 + p.y) * .12; if (p.y > h) { p.y = -3; p.x = rand(0,w); } ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.beginPath(); ctx.arc(p.x,p.y,p.r,0,Math.PI*2); ctx.fill(); });
      splashes = splashes.filter(p => p.life > 0); splashes.forEach(p => { p.x += p.vx * .016; p.y += p.vy * .016; p.vy += 95 * .016; p.life -= .016; ctx.globalAlpha = clamp(p.life / p.max,0,1); ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x,p.y,p.r,0,Math.PI*2); ctx.fill(); }); ctx.globalAlpha = 1;
      if (phase === 'flight') drawAirSquad(t);
    }
    function drawAirSquad(t) {
      const progress = clamp(elapsed / 5.5, 0, 1);
      events.forEach((ev, i) => {
        const local = clamp((elapsed - ev.at) / .75, 0, 1); if (local <= 0) return;
        const x = w + 50 - (w + 100) * local, y = h * (.19 + (i % 3) * .075);
        ctx.save(); ctx.translate(x, y); ctx.filter = ev.kind === 'hit' ? 'none' : 'hue-rotate(105deg) saturate(1.25)'; drawPlane(ctx, 0, 0, .38, -.02, t * .025, 0); ctx.filter = 'none';
        if (ev.kind === 'hit') { ctx.strokeStyle = 'rgba(255,50,70,.75)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0,0,25 + Math.sin(t*.03)*3,0,Math.PI*2); ctx.stroke(); ctx.strokeStyle = '#ff405e'; ctx.beginPath(); ctx.moveTo(-30,0); ctx.lineTo(30,0); ctx.moveTo(0,-30); ctx.lineTo(0,30); ctx.stroke(); }
        else { ctx.strokeStyle = 'rgba(93,255,188,.7)'; ctx.lineWidth = 1.5; ctx.setLineDash([4,4]); ctx.beginPath(); ctx.moveTo(0,12); ctx.lineTo(-10,70); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = '#b5ffdf'; ctx.font = '900 10px system-ui'; ctx.textAlign = 'center'; ctx.fillText(`+${ev.add} · ×${ev.value}`, 0, -22); }
        ctx.restore();
      });
    }
    function paint(t) {
      w = fit.w; h = fit.h; if (!w || !h) return; ctx.clearRect(0,0,w,h);
      if (phase === 'idle' || phase === 'spin' || phase === 'wheelend') { canvas.style.opacity = '1'; if (webgl) webgl.render({ phase, elapsed, events, fishScale, fishColor, rodBend }, t); drawAurora(ctx,w,h,t); drawWheel(t); }
      else { canvas.style.opacity = webgl ? '0' : '1'; if (webgl) webgl.render({ phase, elapsed, events, fishScale, fishColor, rodBend }, t); else drawIceWorld(t); }
    }
    function splashBurst() { const cx = w * .52, cy = h * .81; for (let i = 0; i < 36; i++) splashes.push({ x: cx + rand(-35,35), y: cy + rand(-6,5), vx: rand(-110,110), vy: rand(-145,-25), r: rand(1,3), life: rand(.45,1), max: 1, color: i % 3 ? '#d9f9ff' : '#8ceaff' }); }
    async function play() {
      if (busy || phase === 'spin' || phase === 'fish' || phase === 'flight' || phase === 'settle') return;
      try { bet = getBet(); } catch (e) { $('iceCaption').textContent = e.message; return; }
      busy = true; $('icePlay').disabled = true; $('icePhase').textContent = 'ПОДТВЕРЖДЕНИЕ СТАВКИ'; $('iceCaption').textContent = 'Закрываем ставки и фиксируем результат…';
      try {
        response = await postRound('ice', bet);
        const idx = Number(response.result?.sector ?? 0); const segmentAngle = Math.PI * 2 / 53;
        const desired = -(idx + .5) * segmentAngle;
        startAngle = angle; targetAngle = startAngle + Math.PI * 2 * 7 + (desired - (startAngle % (Math.PI * 2)));
        spinTime = 0; elapsed = 0; last = 0; phase = 'spin'; $('icePhase').textContent = 'КОЛЕСО ВРАЩАЕТСЯ'; $('iceCaption').textContent = 'Ледяные разряды активировали сектора…'; $('iceLog').textContent = `Серверный результат зафиксирован · сектор ${idx + 1} из 53 · хэш ${String(response.hash || '').slice(0, 14)}…`;
        haptic('medium'); tone(310,.1,'square',.035);
      } catch (e) { $('iceCaption').textContent = e.message; $('icePlay').disabled = false; }
      finally { busy = false; }
    }
    function beginFish() {
      phase = 'fish'; elapsed = 0; fishFloat = 0; rodBend = 1; fishX = w * .52; fishScale = response.result?.fish >= 7 ? 1.65 : response.result?.fish >= 5 ? 1.25 : 1;
      const fishIdx = Number(response.result?.fish || 0); fishColor = fishIdx >= 7 ? '#e34e4e' : fishIdx >= 5 ? '#f09a48' : fishIdx >= 2 ? '#57aee0' : '#72c9d9';
      visualMult = Number(response.result?.x || 0); $('icePhase').textContent = 'ПОКЛЁВКА · ВЫЛОВ'; $('iceCaption').textContent = 'Леска натянулась! Рыба выходит из глубины…'; $('iceMult').textContent = `${visualMult.toFixed(2)}×`; splashBurst(); haptic('heavy'); tone(155,.24,'sawtooth',.05);
    }
    function beginFlight() {
      phase = 'flight'; elapsed = 0; events = response.result?.events || []; eventDone = new Set(); $('icePhase').textContent = 'ВОЗДУШНАЯ ФАЗА'; $('iceCaption').textContent = 'Эскадрилья над полыньёй…'; $('iceLog').textContent = 'Грузовые борта и перехватчики проходят над лункой. Итоговый множитель уже зафиксирован сервером.'; haptic('medium');
    }
    function complete() {
      phase = 'settle'; const payout = Number(response?.payout || 0); $('icePhase').textContent = 'РАУНД ЗАВЕРШЁН'; $('iceMult').textContent = `${Number(response?.multiplier || 0).toFixed(2)}×`;
      $('iceCaption').textContent = payout > 0 ? `УЛОВ · +${money(payout)} ₴` : `РЫБА УШЛА · −${money(bet)} ₴`;
      $('iceLog').textContent = `Выплата ${money(payout)} ₴ · результат подтверждён сервером · хэш ${String(response.hash || '').slice(0,18)}…`;
      $('icePlay').disabled = false; $('icePlay').textContent = '↻ СЛЕДУЮЩИЙ РАУНД'; if (payout > 0) { splashBurst(); haptic('success'); tone(920,.28,'triangle',.06); } else { haptic('error'); tone(115,.28,'sawtooth',.05); }
      syncBalance(response.balance);
    }
    function frame(ts) {
      if (dead) return; raf = requestAnimationFrame(frame); if (!last) last = ts; const dt = Math.min(.04,(ts-last)/1000); last = ts;
      if (phase === 'spin') {
        spinTime += dt; const p = clamp(spinTime / (reduced ? 2.2 : 5.2),0,1); const ease = 1 - Math.pow(1-p,4.4); angle = startAngle + (targetAngle-startAngle)*ease;
        if (Math.floor(angle/(Math.PI*2/53)) !== Math.floor((angle-dt*1.5)/(Math.PI*2/53))) { tone(680 + (1-p)*220,.018,'square',.012); haptic('light'); }
        if (p >= 1) { angle = targetAngle; phase = 'wheelend'; const idx = Number(response.result?.fish || 0); $('icePhase').textContent = 'СЕКТОР ЗАФИКСИРОВАН'; $('iceCaption').textContent = response.result?.x > 0 ? `ПОПАДАНИЕ · ×${Number(response.result.x).toFixed(2)}` : 'ПУСТОЙ УЛОВ · ПОДСЕЧКА НЕ УДАЛАСЬ'; $('iceLog').textContent = `Колесо остановилось. Результат: ×${Number(response.result?.x || 0).toFixed(2)}.`; tone(240,.13,'triangle'); setTimeout(() => { if (!dead) beginFish(); }, 550); }
      } else if (phase === 'fish') {
        elapsed += dt; fishFloat += dt * 3.2; rodBend = Math.max(.12,1-elapsed*.22);
        if (elapsed > 2.4) { splashBurst(); beginFlight(); }
      } else if (phase === 'flight') {
        elapsed += dt;
        events.forEach((ev,i) => { if (!eventDone.has(i) && elapsed >= ev.at) { eventDone.add(i); if (ev.kind === 'hit') { fishScale = Math.max(.8,fishScale*.92); $('iceLog').textContent = 'Истребитель прошёл с лазерной отметкой. Эффект столкновения в сцене.'; haptic('heavy'); tone(100,.16,'sawtooth',.045); } else { fishScale = Math.min(1.9,fishScale*1.035); $('iceLog').textContent = `Грузовой самолёт сбросил контейнер +${ev.add} / ×${ev.value}.`; haptic('light'); tone(760,.09,'triangle',.035); } } });
        if (elapsed > 6.1) { complete(); }
      }
      paint(ts);
    }
    root.querySelectorAll('[data-chip]').forEach(b => b.onclick = () => { selected = Number(b.dataset.chip); $('pxBet').value = selected; root.querySelectorAll('[data-chip]').forEach(x => x.classList.toggle('active',x === b)); tone(520,.04); });
    $('icePlay').onclick = play; bindBet(root);
    readBalance().then(s => { $('pxWallet').textContent = `${money(s.balance)} ₴`; $('pxBet').maxBalance = s.balance; }).catch(e => { $('pxWallet').textContent = 'Недоступен'; $('iceCaption').textContent = e.message; });
    raf = requestAnimationFrame(frame);
    return { destroy() { dead = true; cancelAnimationFrame(raf); fit.destroy(); webgl?.destroy(); }, danger: () => busy || ['spin','fish','flight'].includes(phase) };
  }
  window.PremiumArcade = { aviGame, iceGame };
})();
