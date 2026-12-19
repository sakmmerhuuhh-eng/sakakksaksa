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
  const postRound = (game, bet) => api(`/api/arcade/${game}`, {
    method: 'POST', body: JSON.stringify({ request_id: requestId(), bet })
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
    // Exhaust trail and soft volumetric shadow.
    const exhaust = ctx.createLinearGradient(-82, 0, -12, 0); exhaust.addColorStop(0, 'rgba(226,242,248,0)'); exhaust.addColorStop(1, 'rgba(238,247,255,.42)');
    ctx.fillStyle = exhaust; ctx.beginPath(); ctx.moveTo(-85, -2); ctx.quadraticCurveTo(-50, -9, -18, -3); ctx.lineTo(-18, 3); ctx.quadraticCurveTo(-52, 5, -85, 2); ctx.fill();
    ctx.save(); ctx.rotate(pitch);
    // Tailplane and rudder.
    const red = ctx.createLinearGradient(0, -25, 0, 25); red.addColorStop(0, '#ffb3a0'); red.addColorStop(.42, '#e84a4a'); red.addColorStop(1, '#761b2b');
    ctx.fillStyle = '#9f2636'; ctx.strokeStyle = '#ffd0c5'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(-28, -2); ctx.lineTo(-45, -20); ctx.lineTo(-13, -9); ctx.lineTo(-7, -3); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-30, 2); ctx.lineTo(-43, 18); ctx.lineTo(-12, 9); ctx.lineTo(-7, 3); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-32, -1); ctx.lineTo(-26, -23); ctx.lineTo(-8, -9); ctx.lineTo(1, -4); ctx.lineTo(0, 4); ctx.lineTo(-10, 9); ctx.lineTo(-27, 22); ctx.closePath(); ctx.fillStyle = red; ctx.fill(); ctx.stroke();
    // Main wing with airfoil shading.
    ctx.beginPath(); ctx.moveTo(-12, -4); ctx.lineTo(-1, -17); ctx.lineTo(26, -27); ctx.lineTo(18, -5); ctx.lineTo(12, 0); ctx.lineTo(18, 5); ctx.lineTo(26, 27); ctx.lineTo(-1, 17); ctx.lineTo(-12, 4); ctx.closePath(); ctx.fillStyle = '#b72e3d'; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-1, -17); ctx.lineTo(26, -27); ctx.lineTo(18, -5); ctx.closePath(); ctx.fillStyle = '#ff8b7e'; ctx.fill();
    // Fuselage.
    const fus = ctx.createLinearGradient(0, -7, 0, 8); fus.addColorStop(0, '#ffe2d8'); fus.addColorStop(.18, '#f46b5e'); fus.addColorStop(.55, '#d52f42'); fus.addColorStop(1, '#70182a');
    ctx.beginPath(); ctx.moveTo(-38, 0); ctx.quadraticCurveTo(-25, -8, 12, -7); ctx.quadraticCurveTo(36, -5, 43, 0); ctx.quadraticCurveTo(34, 6, 12, 7); ctx.quadraticCurveTo(-25, 8, -38, 0); ctx.fillStyle = fus; ctx.fill(); ctx.strokeStyle = '#ffd2c9'; ctx.lineWidth = 1.3; ctx.stroke();
    // Cockpit, panel lines and insignia.
    ctx.fillStyle = '#aeeaff'; ctx.beginPath(); ctx.ellipse(12, -3.4, 8, 3, -.08, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.strokeStyle = 'rgba(255,230,220,.65)'; ctx.lineWidth = .8; ctx.beginPath(); ctx.moveTo(-22, -5); ctx.lineTo(-20, 5); ctx.moveTo(-8, -6); ctx.lineTo(-7, 6); ctx.stroke();
    ctx.fillStyle = '#f8e6d4'; ctx.beginPath(); ctx.arc(-17, 0, 2.2, 0, Math.PI * 2); ctx.fill();
    // Landing gear.
    ctx.strokeStyle = '#1b2730'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(4, 6); ctx.lineTo(8, 12); ctx.moveTo(8, 12); ctx.lineTo(13, 12); ctx.stroke(); ctx.fillStyle = '#121a23'; ctx.beginPath(); ctx.arc(13, 12, 2.3, 0, Math.PI * 2); ctx.fill();
    // Spinning propeller.
    ctx.translate(43, 0); ctx.rotate(propAngle); ctx.strokeStyle = '#d7e4ea'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(0, -13); ctx.quadraticCurveTo(3, -3, 0, 0); ctx.quadraticCurveTo(-3, 3, 0, 13); ctx.stroke(); ctx.restore(); ctx.restore();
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
    const wing = new T.Mesh(new T.BoxGeometry(1.75, .12, 4.1), bodyMat); wing.position.x = -.08; group.add(wing);
    const wingHighlight = new T.Mesh(new T.BoxGeometry(1.2, .035, 3.2), lightMat); wingHighlight.position.set(.12,.08,0); group.add(wingHighlight);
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
    const T = window.THREE; if (!T || !stage) return null;
    let renderer, observer;
    try {
      renderer = new T.WebGLRenderer({ antialias:true, alpha:false, powerPreference:'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.6)); renderer.setSize(stage.clientWidth,stage.clientHeight,false);
      renderer.shadowMap.enabled=true; renderer.shadowMap.type=T.PCFSoftShadowMap; renderer.outputColorSpace=T.SRGBColorSpace;
      renderer.domElement.className='px-webgl-layer'; stage.appendChild(renderer.domElement);
      const scene=new T.Scene(); scene.background=new T.Color(0x8bb7c8); scene.fog=new T.Fog(0x9fc4d1,24,75);
      const camera=new T.PerspectiveCamera(42,stage.clientWidth/stage.clientHeight,.1,120); camera.position.set(0,9,27); camera.lookAt(0,2,0);
      scene.add(new T.HemisphereLight(0xdff7ff,0x17334a,1.15));
      const sun=new T.DirectionalLight(0xfff0d5,2.1); sun.position.set(-7,16,9); sun.castShadow=true; sun.shadow.mapSize.set(1024,1024); scene.add(sun);
      const fill=new T.PointLight(0x63dff4,1.1,45); fill.position.set(4,7,-8); scene.add(fill);
      const waterGeo=new T.PlaneGeometry(100,70,72,48); waterGeo.rotateX(-Math.PI/2);
      const water=new T.Mesh(waterGeo,new T.MeshStandardMaterial({color:0x075273,metalness:.32,roughness:.24,flatShading:false})); water.position.y=-.45; water.receiveShadow=true; scene.add(water);
      const waterBase=waterGeo.attributes.position.array.slice();
      const leftShip=createCarrierModel(T,-11), rightShip=createCarrierModel(T,11); scene.add(leftShip,rightShip);
      const plane=createPlaneModel(T); plane.scale.setScalar(.84); plane.position.set(-7,2.6,0); scene.add(plane);
      const clouds=[]; const cloudMat=new T.MeshStandardMaterial({color:0xeaf7fb,roughness:1,transparent:true,opacity:.78});
      for(let i=0;i<7;i++){const cloud=new T.Group();for(let j=0;j<4;j++){const puff=new T.Mesh(new T.SphereGeometry(.65+j*.08,12,10),cloudMat);puff.scale.set(1.7,.5,1);puff.position.set((j-1.5)*.7,rand(-.12,.12),rand(-.25,.25));cloud.add(puff);}cloud.position.set(rand(-15,15),rand(5,11),rand(-10,-3));scene.add(cloud);clouds.push(cloud);}
      const resize=()=>{const w=stage.clientWidth,h=stage.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();};
      observer=new ResizeObserver(resize);observer.observe(stage);
      return { render(state,t){
        const pos=waterGeo.attributes.position; for(let i=0;i<pos.count;i++){const k=i*3;pos.array[k+2]=waterBase[k+2]+Math.sin(waterBase[k]*.22+t*.0012)*.09+Math.sin(waterBase[k+1]*.3-t*.001)*.045;} pos.needsUpdate=true;waterGeo.computeVertexNormals();
        const p=clamp(state.progress||0,0,1); plane.position.x=-9.2+p*18.4; plane.position.y=clamp(1.2+(state.altitude||0)*.012,.35,7); plane.rotation.z=state.pitch||0; plane.rotation.x=state.bank||0; plane.userData.prop.rotation.x=t*.04;
        if(state.landed){plane.position.y=.95;plane.rotation.z=0;}
        clouds.forEach((c,i)=>{c.position.x=((c.position.x+.004*(i+1)+15)%30)-15;});
        camera.position.x=plane.position.x*.12;camera.position.y=9+plane.position.y*.15;camera.lookAt(plane.position.x*.25,2.2,0);
        renderer.render(scene,camera);
      }, destroy(){observer?.disconnect();scene.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material){(Array.isArray(o.material)?o.material:[o.material]).forEach(m=>m.dispose());}});renderer.dispose();renderer.domElement.remove();} };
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
    let dead = false, raf = 0, busy = false, running = false, last = 0, elapsed = 0, speed = 1, response = null, events = [], particles = [], shake = 0;
    let plane = { x: 0, y: 0, vx: 156, vy: -2, pitch: .045, bank: 0, prop: 0 }, bet = 0, counter = 0, processed = 0, sceneTime = 0;
    root.innerHTML = shell('Aviamasters', 'Полёт над океаном · аэродинамика · мягкая посадка', `<div class="px-speed"><span>ВРЕМЯ</span>${[['0.5','Медленно'],['1','Норма'],['2','Быстро'],['4','Ускоренно']].map(([v,n]) => `<button type="button" data-speed="${v}" class="${v === '1' ? 'active' : ''}">${n} <b>${v}×</b></button>`).join('')}</div><div class="px-flight px-flight-real"><canvas id="aviCanvas" aria-label="Детализированная сцена полёта"></canvas><div class="px-flight-hud"><div><small>ВЫСОТА</small><b id="aviAlt">120 м</b></div><div><small>ДИСТАНЦИЯ</small><b id="aviDist">0%</b></div><div><small>СКОРОСТЬ</small><b id="aviSpeed">156 км/ч</b></div></div><div class="px-counter">ТЕКУЩИЙ СЧЁТ <b id="aviCounter">—</b></div><div class="px-flight-msg" id="aviMsg">Авианосец на горизонте. Готов к запуску.</div></div>${betPanel()}<button class="px-primary" id="aviPlay">✈ НАЧАТЬ ПОЛЁТ</button><div class="px-log" id="aviLog">Раунд фиксируется сервером до старта. Собирай бонусы и следи за тягой, высотой и креном.</div>`);
    const canvas = $('aviCanvas'), fit = canvasFit(canvas), ctx = fit.ctx;
    const webgl = createAvi3D(root.querySelector('.px-flight')); if (webgl) canvas.style.opacity = '0';
    window.gsap?.from(root.querySelector('.px-shell'), { opacity: 0, y: 16, duration: .45, ease: 'power2.out' });
    let w = fit.w, h = fit.h;
    function resetFlight(r) {
      response = r; events = r.result?.events || []; processed = 0; particles = []; elapsed = 0; last = 0; sceneTime = 0;
      w = fit.w; h = fit.h; plane = { x: w * .13, y: h * .48, vx: 158, vy: -4, pitch: .035, bank: 0, prop: 0 };
      counter = bet; running = true; $('aviPlay').disabled = true; $('aviPlay').textContent = 'ПОЛЁТ ИДЁТ'; $('aviMsg').className = 'px-flight-msg'; $('aviMsg').textContent = 'Разгон… скорость набирается, крыло создаёт подъёмную силу.';
      $('aviLog').textContent = `Раунд #${r.round_id || '—'} · хэш ${String(r.hash || '').slice(0, 16)}…`; haptic('medium'); tone(260, .18, 'sawtooth', .045);
    }
    function burst(x, y, color, n = 18) { for (let i = 0; i < n; i++) particles.push({ x, y, vx: rand(-75,75), vy: rand(-90,40), life: rand(.35,.8), max: .8, color, size: rand(1,3.5) }); }
    function applyEvent(ev) {
      const px = plane.x, py = plane.y;
      if (ev.kind === 'rocket') { counter = Math.max(0, counter / 2); plane.vy += 68; plane.vx *= .91; shake = 10; burst(px, py, '#ff694e', 26); $('aviLog').textContent = 'Ракета рядом! Турбулентность и потеря части подъёмной силы.'; tone(90, .22, 'sawtooth', .05); haptic('heavy'); }
      else if (ev.kind === 'multi') { counter = Math.min(bet * 250, counter * ev.value); plane.vy -= 22; plane.pitch = Math.max(-.14, plane.pitch - .035); burst(px, py, '#ffd56d', 16); $('aviLog').textContent = `Грузовой сброс: усиление тяги ×${ev.value}.`; tone(760, .11, 'triangle'); haptic('light'); }
      else { counter = Math.min(bet * 250, counter + ev.value); plane.vy -= 15; burst(px, py, '#64ffc0', 16); $('aviLog').textContent = `Подобран воздушный бонус +${ev.value}.`; tone(620, .1, 'triangle'); haptic('light'); }
    }
    function paint(t) {
      w = fit.w; h = fit.h; if (!w || !h) return;
      ctx.save(); if (shake > 0) { ctx.translate(rand(-shake, shake), rand(-shake, shake)); shake *= .84; if (shake < .4) shake = 0; }
      const sky = ctx.createLinearGradient(0, 0, 0, h * .78); sky.addColorStop(0, '#163a61'); sky.addColorStop(.42, '#4b91ad'); sky.addColorStop(1, '#c5d9d9'); ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
      const sun = ctx.createRadialGradient(w * .77, h * .18, 2, w * .77, h * .18, h * .44); sun.addColorStop(0, 'rgba(255,238,196,.52)'); sun.addColorStop(1, 'rgba(255,238,196,0)'); ctx.fillStyle = sun; ctx.fillRect(0, 0, w, h * .78);
      for (let i = 0; i < 7; i++) drawCloud(ctx, ((i * 103 - t * (.008 + i * .0008)) % (w + 120) + w + 120) % (w + 120) - 35, h * (.12 + (i % 3) * .095), .42 + (i % 3) * .17, .18 + (i % 2) * .13);
      const waterY = h * .73; drawOcean(ctx, w, h, t, waterY);
      // Distant coastline haze and spray around hulls.
      ctx.fillStyle = 'rgba(219,241,241,.12)'; ctx.fillRect(0, waterY - 6, w, 10);
      drawCarrier(ctx, 8, waterY - 2, .76, 1); drawCarrier(ctx, w - 142, waterY - 2, .78, 1);
      const progress = clamp(plane.x / (w * .84), 0, 1);
      // Cloud wisps follow the aircraft.
      ctx.strokeStyle = 'rgba(242,250,255,.45)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(plane.x - 55, plane.y + 5); ctx.quadraticCurveTo(plane.x - 88, plane.y + 13, plane.x - 116, plane.y + 8); ctx.stroke();
      drawPlane(ctx, plane.x, plane.y, .83, plane.pitch, plane.prop, plane.bank);
      events.forEach(ev => {
        const ex = w * (.16 + ev.at * .72); if (Math.abs(ex - plane.x) < 85) {
          ctx.save(); ctx.translate(ex, h * (.26 + (events.indexOf(ev) % 3) * .09));
          ctx.shadowBlur = 18; ctx.shadowColor = ev.kind === 'rocket' ? '#ff4b63' : '#9dffcf'; ctx.fillStyle = ev.kind === 'rocket' ? '#ff4b63' : ev.kind === 'multi' ? '#ffc75b' : '#48eeb0';
          ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0; ctx.fillStyle = '#0a1b28'; ctx.font = '900 9px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(ev.kind === 'rocket' ? '!' : ev.kind === 'multi' ? `×${ev.value}` : `+${ev.value}`, 0, 1); ctx.restore();
        }
      });
      particles = particles.filter(p => p.life > 0); particles.forEach(p => { p.x += p.vx * .016; p.y += p.vy * .016; p.vy += 45 * .016; p.life -= .016; ctx.globalAlpha = clamp(p.life / p.max, 0, 1); ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill(); }); ctx.globalAlpha = 1;
      ctx.restore();
      webgl?.render({ progress: clamp((plane.x - w * .13) / (w * .71), 0, 1), altitude: waterY - plane.y, pitch: plane.pitch, bank: plane.bank, landed: !!(response?.result?.landed && !running && $('aviMsg')?.classList.contains('good')) }, t);
      $('aviAlt').textContent = `${Math.max(0, Math.round((waterY - plane.y) * 2.1))} м`;
      $('aviDist').textContent = `${Math.round(progress * 100)}%`;
      $('aviSpeed').textContent = `${Math.round(plane.vx * 1.18)} км/ч`;
      $('aviCounter').textContent = `${money(counter)} ₴`;
    }
    function finish() {
      running = false; const won = !!response?.result?.landed, payout = Number(response?.payout || 0);
      if (won) { plane.x = w * .83; plane.y = h * .64; burst(plane.x, plane.y + 10, '#e8f5ff', 22); $('aviMsg').textContent = `ПОСАДКА УСПЕШНА · +${money(payout)} ₴`; $('aviMsg').classList.add('good'); $('aviLog').textContent = `Самолёт достиг палубы. Выплата подтверждена сервером: ${money(payout)} ₴.`; tone(880, .3, 'triangle', .06); haptic('success'); }
      else { $('aviMsg').textContent = `ПОЛЁТ ЗАВЕРШЁН · −${money(bet)} ₴`; $('aviMsg').classList.add('bad'); $('aviLog').textContent = 'Самолёт потерял подъёмную силу. Раунд завершён без выплаты.'; burst(plane.x, h * .73, '#ff7b5e', 34); tone(105, .35, 'sawtooth', .07); haptic('error'); }
      counter = payout; $('aviCounter').textContent = `${money(payout)} ₴`; $('aviPlay').disabled = false; $('aviPlay').textContent = '↻ СЛЕДУЮЩИЙ ПОЛЁТ'; syncBalance(response.balance);
    }
    function frame(ts) {
      if (dead) return; raf = requestAnimationFrame(frame); if (!last) last = ts;
      const raw = Math.min(.04, (ts - last) / 1000); last = ts; const dt = raw * speed; sceneTime += dt * 1000;
      if (running) {
        elapsed += dt;
        // Simplified fixed-wing flight model: thrust, quadratic drag, lift, gravity, pitch and bank.
        const throttle = elapsed < .8 ? 1.12 : .52;
        const drag = .00042 * plane.vx * plane.vx;
        plane.vx += (44 * throttle - drag) * dt; plane.vx = clamp(plane.vx, 70, 255);
        const aoa = clamp(.12 - plane.pitch * .55, -.18, .34);
        const lift = (plane.vx / 170) ** 2 * 48 * clamp(.28 + aoa * 2.4, .05, .85);
        plane.vy += (35 - lift) * dt;
        plane.y += plane.vy * dt; plane.x += plane.vx * dt * .52;
        plane.pitch += ((plane.vy < -5 ? -.025 : plane.vy > 25 ? .07 : .01) - plane.pitch) * Math.min(1, dt * 1.7);
        plane.bank = clamp(-plane.vy * .0018, -.18, .22); plane.prop += dt * plane.vx * .095;
        const p = clamp(plane.x / (w * .84), 0, 1);
        while (processed < events.length && p >= events[processed].at) applyEvent(events[processed++]);
        if (response?.result?.landed && p > .82) { plane.vy *= .86; plane.y += (h * .64 - plane.y) * Math.min(1, dt * 2.2); }
        if (!response?.result?.landed && p > .82) { plane.vy += 30 * dt; plane.pitch = Math.min(.42, plane.pitch + dt * .14); }
        if (elapsed > 9.5 || plane.x > w * .89 || plane.y > h * .88) finish();
      }
      paint(sceneTime);
    }
    async function play() {
      if (busy || running) return; try { bet = getBet(); } catch (e) { $('aviMsg').textContent = e.message; return; }
      busy = true; $('aviPlay').disabled = true; $('aviMsg').textContent = 'Фиксируем раунд на сервере…';
      try { const r = await postRound('avi', bet); resetFlight(r); }
      catch (e) { $('aviMsg').textContent = e.message; $('aviPlay').disabled = false; }
      finally { busy = false; }
    }
    $('aviPlay').onclick = play;
    root.querySelectorAll('[data-speed]').forEach(b => b.onclick = () => { speed = Number(b.dataset.speed); root.querySelectorAll('[data-speed]').forEach(x => x.classList.toggle('active', x === b)); tone(480, .04); });
    bindBet(root); readBalance().then(s => { $('pxWallet').textContent = `${money(s.balance)} ₴`; const input = $('pxBet'); input.maxBalance = s.balance; }).catch(e => { $('pxWallet').textContent = 'Недоступен'; $('aviMsg').textContent = e.message; });
    raf = requestAnimationFrame(frame);
    return { destroy() { dead = true; cancelAnimationFrame(raf); fit.destroy(); webgl?.destroy(); }, danger: () => busy || running };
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
