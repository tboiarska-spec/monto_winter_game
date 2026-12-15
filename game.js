// MONTO — Зимові Санки Кролика. Автономне demo-прев'ю (без збірки) тієї ж гри,
// що реалізована як повноцінний React+TS+Vite проєкт у вихідних файлах.
// Рушій — 2.5D HTML5 Canvas зі спрайтами (без Three.js/WebGL): бекграунд і всі
// рухомі об'єкти — це PNG-картинки (або деталізовані canvas-заглушки, поки
// реальних файлів немає в public/sprites/).
(function () {
  "use strict";

  // ---------------------------------------------------------- конфіг акції
  var PROMO = {
    roundSeconds: 38,
    lives: 3,
    tiers: [
      { id: "basic", label: "Базовий", minCarrots: 0, code: "SNOW30", discountText: "−30% до відсоткової ставки за позикою" },
      { id: "advanced", label: "Просунутий", minCarrots: 15, code: "SN45W", discountText: "−45% до відсоткової ставки за позикою" },
      { id: "max", label: "Максимальний", minCarrots: 30, code: "WINTER60", discountText: "−60% до відсоткової ставки за позикою" }
    ]
  };

  function getPromoTier(carrots) {
    var best = PROMO.tiers[0];
    for (var i = 0; i < PROMO.tiers.length; i++) {
      if (carrots >= PROMO.tiers[i].minCarrots) best = PROMO.tiers[i];
    }
    return best;
  }

  // ---------------------------------------------------------- ігрові константи
  var LANE_OFFSET = [-1, 0, 1]; // -1=ліва смуга, 0=центр, 1=права
  var DEPTH_CATCH = 1, DEPTH_DESPAWN = 1.3;
  var BASE_DEPTH_SPEED = 0.38, MAX_DEPTH_SPEED = 0.58, DEPTH_SPEED_RAMP = 0.0065;
  var DEPTH_EASE_POWER = 1.7;
  var SCALE_MIN = 0.06, SCALE_MAX = 1.0;
  var SPREAD_MIN = 0.012, SPREAD_MAX = 0.4;
  var CATCH_WINDOW = 0.055, COLLIDE_LANE_THRESHOLD = 0.42;
  var LANE_SWITCH_MS = 170, JUMP_MS = 620, JUMP_HEIGHT = 0.22;
  var TRAMPOLINE_JUMP_MS = 950, TRAMPOLINE_JUMP_HEIGHT = 0.4;
  var AIRBORNE_CLEAR = 0.09;
  var INVULNERABLE_MS = 1500;
  var CARROT_VALUE = 1;
  var SPAWN_MIN = 0.62, SPAWN_MAX = 1.05;

  // ---------------------------------------------------------- звуки (Web Audio, без файлів)
  var audioCtx = null;
  function ensureAudio() {
    if (!audioCtx) {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      try { audioCtx = new Ctx(); } catch (err) { return null; }
    }
    if (audioCtx.state === "suspended") audioCtx.resume().catch(function () {});
    return audioCtx;
  }

  function playTone(opts) {
    var ctx = ensureAudio();
    if (!ctx) return;
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = opts.type || "sine";
    var now = ctx.currentTime;
    osc.frequency.setValueAtTime(opts.freq, now);
    if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(opts.slideTo, now + opts.duration);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(opts.peak || 0.22, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + opts.duration + 0.03);
  }

  function sndCarrot() { playTone({ freq: 620, slideTo: 980, duration: 0.12, type: "triangle", peak: 0.16 }); }
  function sndJump() { playTone({ freq: 300, slideTo: 620, duration: 0.16, type: "sine", peak: 0.18 }); }
  function sndTrampoline() { playTone({ freq: 200, slideTo: 800, duration: 0.28, type: "sawtooth", peak: 0.2 }); }
  function sndHit() {
    var ctx = ensureAudio();
    if (!ctx) return;
    var size = Math.floor(ctx.sampleRate * 0.18);
    var buffer = ctx.createBuffer(1, size, ctx.sampleRate);
    var data = buffer.getChannelData(0);
    for (var i = 0; i < size; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / size);
    var noise = ctx.createBufferSource();
    noise.buffer = buffer;
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
    var filter = ctx.createBiquadFilter();
    filter.type = "lowpass"; filter.frequency.value = 500;
    noise.connect(filter); filter.connect(gain); gain.connect(ctx.destination);
    noise.start();
  }

  function startSlideLoop() {
    var ctx = ensureAudio();
    if (!ctx) return null;
    var bufferSize = Math.floor(ctx.sampleRate * 2);
    var buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    var data = buffer.getChannelData(0);
    var lastOut = 0;
    for (var i = 0; i < bufferSize; i++) {
      var white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.02 * white) / 1.02;
      data[i] = lastOut * 3.2;
    }
    var noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    var filter = ctx.createBiquadFilter();
    filter.type = "lowpass"; filter.frequency.value = 500;
    var gain = ctx.createGain();
    gain.gain.value = 0.0001;
    noise.connect(filter); filter.connect(gain); gain.connect(ctx.destination);
    noise.start();
    var stopped = false;
    return {
      setIntensity: function (amount) {
        if (stopped) return;
        var c = Math.max(0, Math.min(1, amount));
        gain.gain.setTargetAtTime(c * 0.1, ctx.currentTime, 0.08);
        filter.frequency.setTargetAtTime(420 + c * 900, ctx.currentTime, 0.12);
      },
      stop: function () {
        if (stopped) return;
        stopped = true;
        try {
          gain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.05);
          setTimeout(function () { try { noise.stop(); } catch (err) {} }, 200);
        } catch (err) {}
      }
    };
  }

  function sndLanding(big) {
    var ctx = ensureAudio();
    if (!ctx) return;
    var duration = big ? 0.3 : 0.16;
    var size = Math.floor(ctx.sampleRate * duration);
    var buffer = ctx.createBuffer(1, size, ctx.sampleRate);
    var data = buffer.getChannelData(0);
    for (var i = 0; i < size; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / size, 1.4);
    var noise = ctx.createBufferSource();
    noise.buffer = buffer;
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(big ? 0.45 : 0.25, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
    var filter = ctx.createBiquadFilter();
    filter.type = "lowpass"; filter.frequency.value = big ? 420 : 320;
    noise.connect(filter); filter.connect(gain); gain.connect(ctx.destination);
    noise.start();
  }

  // ---------------------------------------------------------- спрайти + деталізовані canvas-заглушки
  // Доки в public/sprites/ (тут — просто поруч із game.js, у тому ж "sprites/")
  // немає реальних PNG, кожен елемент підмінюється повністю промальованою
  // canvas-ілюстрацією (не примітивом) — як тільки файл з'являється, він
  // підхоплюється сам, без змін коду.

  function drawBuildingRow(ctx, w, h, topMin, topMax, count, baseColor, withGarland) {
    var segW = w / count;
    for (var i = 0; i < count; i++) {
      var bw = segW * (0.82 + Math.random() * 0.3);
      var bx = i * segW + (segW - bw) / 2;
      var top = topMin + Math.random() * (topMax - topMin);
      ctx.fillStyle = baseColor;
      ctx.fillRect(bx, top, bw, h - top);
      var cols = Math.max(2, Math.floor(bw / 22));
      var rows = Math.max(3, Math.floor((h - top) / 24));
      for (var r = 0; r < rows; r++) {
        for (var c2 = 0; c2 < cols; c2++) {
          if (Math.random() < 0.45) continue;
          ctx.fillStyle = Math.random() < 0.6 ? "rgba(255,214,140,0.9)" : "rgba(160,215,255,0.8)";
          var ww = (bw - 12) / cols;
          ctx.fillRect(bx + 6 + c2 * ww, top + 10 + r * 22, ww - 4, 10);
        }
      }
      if (withGarland) {
        ctx.strokeStyle = "rgba(255,190,120,0.85)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (var gx = 0; gx <= bw; gx += 10) {
          var gy = top + 4 + Math.sin(gx * 0.5 + i) * 3;
          if (gx === 0) ctx.moveTo(bx + gx, gy); else ctx.lineTo(bx + gx, gy);
        }
        ctx.stroke();
      }
      if (i % 3 === 1) {
        var twx = bx + bw * 0.5;
        ctx.fillStyle = "rgba(10,10,20,0.9)";
        ctx.fillRect(twx - 10, top - 26, 20, 22);
        ctx.beginPath();
        ctx.moveTo(twx - 13, top - 26); ctx.lineTo(twx, top - 40); ctx.lineTo(twx + 13, top - 26);
        ctx.closePath(); ctx.fill();
      }
    }
  }

  function drawBgCityPlaceholder(ctx, w, h) {
    var sky = ctx.createLinearGradient(0, 0, 0, h * 0.62);
    sky.addColorStop(0, "#060b1c"); sky.addColorStop(0.55, "#16234a"); sky.addColorStop(1, "#4a3a66");
    ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h * 0.62);
    for (var i = 0; i < 70; i++) {
      ctx.fillStyle = "rgba(255,255,255," + (Math.random() * 0.6 + 0.2) + ")";
      ctx.beginPath();
      ctx.arc(Math.random() * w, Math.random() * h * 0.4, Math.random() * 1.2 + 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
    drawBuildingRow(ctx, w, h, h * 0.28, h * 0.5, 7, "#0a1024", false);
    drawBuildingRow(ctx, w, h, h * 0.4, h * 0.58, 5, "#2a1414", true);
    var ground = ctx.createLinearGradient(0, h * 0.56, 0, h);
    ground.addColorStop(0, "#eaf2fb"); ground.addColorStop(1, "#c3d8ef");
    ctx.fillStyle = ground; ctx.fillRect(0, h * 0.56, w, h * 0.44);
  }

  function drawCarrotPlaceholder(ctx, w, h) {
    ctx.clearRect(0, 0, w, h);
    var cx = w / 2;
    ctx.strokeStyle = "#2b9a3c";
    ctx.lineWidth = w * 0.045; ctx.lineCap = "round";
    [-0.16, -0.05, 0.05, 0.16].forEach(function (dx) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * w, h * 0.22);
      ctx.quadraticCurveTo(cx + dx * w * 1.6, h * 0.08, cx + dx * w * 0.6, h * 0.02);
      ctx.stroke();
    });
    var bodyGrad = ctx.createLinearGradient(cx - w * 0.22, 0, cx + w * 0.22, 0);
    bodyGrad.addColorStop(0, "#ff9a4d"); bodyGrad.addColorStop(0.5, "#ff6a10"); bodyGrad.addColorStop(1, "#e24e00");
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.moveTo(cx - w * 0.2, h * 0.26);
    ctx.quadraticCurveTo(cx - w * 0.26, h * 0.55, cx, h * 0.96);
    ctx.quadraticCurveTo(cx + w * 0.26, h * 0.55, cx + w * 0.2, h * 0.26);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.15)"; ctx.lineWidth = 1.5;
    for (var r = 0.35; r < 0.9; r += 0.14) {
      ctx.beginPath();
      ctx.moveTo(cx - w * 0.17 * (1 - r * 0.5), h * r);
      ctx.lineTo(cx + w * 0.17 * (1 - r * 0.5), h * r);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(255,255,255,0.45)";
    ctx.beginPath(); ctx.ellipse(cx - w * 0.08, h * 0.42, w * 0.05, h * 0.16, -0.2, 0, Math.PI * 2); ctx.fill();
  }

  function drawRampPlaceholder(ctx, w, h) {
    ctx.clearRect(0, 0, w, h);
    var grad = ctx.createLinearGradient(0, h * 0.1, 0, h * 0.95);
    grad.addColorStop(0, "#2be0c4"); grad.addColorStop(1, "#0a8f7a");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(w * 0.08, h * 0.95); ctx.lineTo(w * 0.22, h * 0.12);
    ctx.lineTo(w * 0.78, h * 0.12); ctx.lineTo(w * 0.92, h * 0.95);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#0a6a5a";
    ctx.fillRect(w * 0.05, h * 0.85, w * 0.2, h * 0.12);
    ctx.fillRect(w * 0.75, h * 0.85, w * 0.2, h * 0.12);
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    for (var i = 0; i < 3; i++) {
      var cy = h * (0.75 - i * 0.22);
      ctx.beginPath();
      ctx.moveTo(w * 0.5, cy - h * 0.08);
      ctx.lineTo(w * 0.38, cy + h * 0.02); ctx.lineTo(w * 0.45, cy + h * 0.02);
      ctx.lineTo(w * 0.45, cy + h * 0.1); ctx.lineTo(w * 0.55, cy + h * 0.1);
      ctx.lineTo(w * 0.55, cy + h * 0.02); ctx.lineTo(w * 0.62, cy + h * 0.02);
      ctx.closePath(); ctx.fill();
    }
  }

  function drawMonsterPlaceholder(ctx, w, h) {
    ctx.clearRect(0, 0, w, h);
    var cx = w / 2, bodyTop = h * 0.3, bodyBottom = h * 0.92, midY = (bodyTop + bodyBottom) / 2;
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.beginPath(); ctx.ellipse(cx, h * 0.95, w * 0.3, h * 0.04, 0, 0, Math.PI * 2); ctx.fill();
    var bodyGrad = ctx.createRadialGradient(cx - w * 0.1, bodyTop + (bodyBottom - bodyTop) * 0.3, 10, cx, bodyTop, w * 0.6);
    bodyGrad.addColorStop(0, "#ffffff"); bodyGrad.addColorStop(1, "#d7e6f5");
    ctx.fillStyle = bodyGrad;
    ctx.beginPath(); ctx.ellipse(cx, midY, w * 0.34, (bodyBottom - bodyTop) / 2, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#eef5ff";
    ctx.beginPath(); ctx.ellipse(cx - w * 0.36, bodyTop + (bodyBottom - bodyTop) * 0.5, w * 0.1, h * 0.14, 0.3, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx + w * 0.36, bodyTop + (bodyBottom - bodyTop) * 0.5, w * 0.1, h * 0.14, -0.3, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath(); ctx.arc(cx - w * 0.12, bodyTop + (bodyBottom - bodyTop) * 0.32, w * 0.1, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx + w * 0.12, bodyTop + (bodyBottom - bodyTop) * 0.32, w * 0.1, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#17202b";
    ctx.beginPath(); ctx.arc(cx - w * 0.1, bodyTop + (bodyBottom - bodyTop) * 0.34, w * 0.045, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx + w * 0.14, bodyTop + (bodyBottom - bodyTop) * 0.34, w * 0.045, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#17202b"; ctx.lineWidth = w * 0.02; ctx.lineCap = "round";
    ctx.beginPath(); ctx.arc(cx, bodyTop + (bodyBottom - bodyTop) * 0.48, w * 0.09, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();

    // Ріжки
    ctx.fillStyle = "#c9a35a";
    ctx.beginPath();
    ctx.moveTo(cx - w * 0.3, bodyTop - h * 0.02);
    ctx.quadraticCurveTo(cx - w * 0.38, bodyTop - h * 0.14, cx - w * 0.28, bodyTop - h * 0.2);
    ctx.quadraticCurveTo(cx - w * 0.24, bodyTop - h * 0.08, cx - w * 0.2, bodyTop - h * 0.01);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx + w * 0.3, bodyTop - h * 0.02);
    ctx.quadraticCurveTo(cx + w * 0.38, bodyTop - h * 0.14, cx + w * 0.28, bodyTop - h * 0.2);
    ctx.quadraticCurveTo(cx + w * 0.24, bodyTop - h * 0.08, cx + w * 0.2, bodyTop - h * 0.01);
    ctx.closePath(); ctx.fill();

    // Навушники
    ctx.strokeStyle = "#2fb8e0"; ctx.lineWidth = w * 0.05;
    ctx.beginPath(); ctx.arc(cx, bodyTop - h * 0.02, w * 0.33, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke();
    ctx.fillStyle = "#e0384f";
    ctx.beginPath(); ctx.ellipse(cx - w * 0.33, bodyTop + h * 0.02, w * 0.09, h * 0.07, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx + w * 0.33, bodyTop + h * 0.02, w * 0.09, h * 0.07, 0, 0, Math.PI * 2); ctx.fill();

    // Новорічна шапка з помпоном
    ctx.fillStyle = "#d9273f";
    ctx.beginPath();
    ctx.moveTo(cx - w * 0.22, bodyTop + h * 0.02);
    ctx.quadraticCurveTo(cx, bodyTop - h * 0.26, cx + w * 0.2, bodyTop + h * 0.01);
    ctx.quadraticCurveTo(cx, bodyTop - h * 0.02, cx - w * 0.22, bodyTop + h * 0.02);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath(); ctx.ellipse(cx - w * 0.06, bodyTop - h * 0.02, w * 0.18, h * 0.035, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx + w * 0.18, bodyTop - h * 0.22, w * 0.065, 0, Math.PI * 2); ctx.fill();
  }

  function drawBunnySledPlaceholder(ctx, w, h) {
    ctx.clearRect(0, 0, w, h);
    var cx = w / 2;
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.beginPath(); ctx.ellipse(cx, h * 0.93, w * 0.34, h * 0.025, 0, 0, Math.PI * 2); ctx.fill();

    var deckY = h * 0.82, deckH = h * 0.08;
    var woodGrad = ctx.createLinearGradient(0, deckY, 0, deckY + deckH);
    woodGrad.addColorStop(0, "#9a5a30"); woodGrad.addColorStop(1, "#6e3b1c");
    ctx.fillStyle = woodGrad;
    ctx.fillRect(cx - w * 0.3, deckY, w * 0.6, deckH);
    ctx.strokeStyle = "rgba(0,0,0,0.3)"; ctx.lineWidth = 1;
    for (var p = 1; p < 4; p++) {
      ctx.beginPath(); ctx.moveTo(cx - w * 0.3 + p * w * 0.15, deckY); ctx.lineTo(cx - w * 0.3 + p * w * 0.15, deckY + deckH); ctx.stroke();
    }
    ctx.strokeStyle = "#c6203a"; ctx.lineWidth = w * 0.025; ctx.lineCap = "round";
    [-1, 1].forEach(function (side) {
      ctx.beginPath();
      ctx.moveTo(cx + side * w * 0.33, deckY + deckH);
      ctx.lineTo(cx + side * w * 0.33, deckY + deckH + h * 0.05);
      ctx.quadraticCurveTo(cx + side * w * 0.33, deckY + deckH + h * 0.1, cx + side * w * 0.24, deckY + deckH + h * 0.1);
      ctx.stroke();
    });

    ctx.fillStyle = "#2b2b33";
    ctx.fillRect(cx - w * 0.14, h * 0.64, w * 0.1, h * 0.2);
    ctx.fillRect(cx + w * 0.04, h * 0.64, w * 0.1, h * 0.2);
    ctx.fillStyle = "#f4f4f4";
    ctx.beginPath(); ctx.ellipse(cx - w * 0.09, h * 0.835, w * 0.075, h * 0.03, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx + w * 0.09, h * 0.835, w * 0.075, h * 0.03, 0, 0, Math.PI * 2); ctx.fill();

    var hoodieGrad = ctx.createLinearGradient(cx - w * 0.22, 0, cx + w * 0.22, 0);
    hoodieGrad.addColorStop(0, "#d8354c"); hoodieGrad.addColorStop(0.5, "#c6203a"); hoodieGrad.addColorStop(1, "#8f1527");
    ctx.fillStyle = hoodieGrad;
    ctx.beginPath();
    ctx.moveTo(cx - w * 0.2, h * 0.68);
    ctx.quadraticCurveTo(cx - w * 0.26, h * 0.42, cx - w * 0.14, h * 0.3);
    ctx.quadraticCurveTo(cx, h * 0.24, cx + w * 0.14, h * 0.3);
    ctx.quadraticCurveTo(cx + w * 0.26, h * 0.42, cx + w * 0.2, h * 0.68);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#a81b30";
    ctx.beginPath(); ctx.ellipse(cx, h * 0.33, w * 0.15, h * 0.06, 0, 0, Math.PI, true); ctx.fill();
    ctx.fillStyle = hoodieGrad;
    ctx.beginPath(); ctx.ellipse(cx - w * 0.28, h * 0.52, w * 0.07, h * 0.12, 0.3, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx + w * 0.28, h * 0.52, w * 0.07, h * 0.12, -0.3, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath(); ctx.arc(cx - w * 0.33, h * 0.6, w * 0.045, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx + w * 0.33, h * 0.6, w * 0.045, 0, Math.PI * 2); ctx.fill();

    var headGrad = ctx.createRadialGradient(cx - w * 0.05, h * 0.17, 4, cx, h * 0.2, w * 0.2);
    headGrad.addColorStop(0, "#ffffff"); headGrad.addColorStop(1, "#e7edf5");
    ctx.fillStyle = headGrad;
    ctx.beginPath(); ctx.ellipse(cx, h * 0.2, w * 0.15, h * 0.1, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#2b2b33"; ctx.lineWidth = w * 0.012;
    ctx.beginPath(); ctx.moveTo(cx + w * 0.14, h * 0.19); ctx.lineTo(cx + w * 0.2, h * 0.185); ctx.stroke();

    ctx.fillStyle = "#ffffff";
    [-1, 1].forEach(function (side) {
      ctx.beginPath();
      ctx.ellipse(cx + side * w * 0.065, h * 0.06, w * 0.045, h * 0.09, side * 0.12, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.fillStyle = "#ffc9d6";
    [-1, 1].forEach(function (side) {
      ctx.beginPath();
      ctx.ellipse(cx + side * w * 0.065, h * 0.07, w * 0.02, h * 0.06, side * 0.12, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function makePlaceholderCanvas(w, h, draw) {
    var c = document.createElement("canvas");
    c.width = w; c.height = h;
    draw(c.getContext("2d"), w, h);
    return c;
  }

  var SPRITE_DEFS = {
    bgCity: { file: "sprites/bg-city.png", w: 1080, h: 1920, draw: drawBgCityPlaceholder },
    bunny: { file: "sprites/bunny-sled.png", w: 600, h: 800, draw: drawBunnySledPlaceholder },
    monster: { file: "sprites/monster.png", w: 480, h: 560, draw: drawMonsterPlaceholder },
    carrot: { file: "sprites/carrot.png", w: 260, h: 380, draw: drawCarrotPlaceholder },
    ramp: { file: "sprites/ramp.png", w: 480, h: 340, draw: drawRampPlaceholder }
  };

  function loadSprite(def) {
    return new Promise(function (resolve) {
      var done = false;
      var finish = function (result) {
        if (done) return;
        done = true;
        resolve(result);
      };
      var placeholder = function () {
        finish({ img: makePlaceholderCanvas(def.w, def.h, def.draw), w: def.w, h: def.h });
      };
      // Запобіжник: якщо подія load/error з якоїсь причини не прийде
      // (повільна/нестандартна мережа, обмеження пісочниці) — все одно
      // не блокуємо старт гри, а підставляємо заглушку.
      setTimeout(placeholder, 2500);
      try {
        var img = new Image();
        img.onload = function () { finish({ img: img, w: def.w, h: def.h }); };
        img.onerror = placeholder;
        img.src = def.file;
      } catch (err) {
        placeholder();
      }
    });
  }

  function loadAllSprites() {
    var keys = Object.keys(SPRITE_DEFS);
    return Promise.all(keys.map(function (k) { return loadSprite(SPRITE_DEFS[k]); })).then(function (results) {
      var out = {};
      keys.forEach(function (k, i) { out[k] = results[i]; });
      return out;
    });
  }

  function drawCover(ctx, img, x, y, w, h) {
    var sw = img.width, sh = img.height;
    if (!sw || !sh) return;
    var scale = Math.max(w / sw, h / sh);
    var rw = sw * scale, rh = sh * scale;
    ctx.drawImage(img, x + (w - rw) / 2, y + (h - rh) / 2, rw, rh);
  }

  // ---------------------------------------------------------- проекція 2.5D
  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
  function depthCurve(t) { return Math.pow(Math.max(0, t), DEPTH_EASE_POWER); }

  function project(view, depth, laneOffset) {
    var c = depthCurve(depth);
    var scale = SCALE_MIN + (SCALE_MAX - SCALE_MIN) * c;
    var y = view.horizonY + (view.groundY - view.horizonY) * c;
    var spread = view.w * (SPREAD_MIN + (SPREAD_MAX - SPREAD_MIN) * c);
    return { x: view.cx + laneOffset * spread, y: y, scale: scale };
  }

  var ENTITY_VISUAL = {
    carrot: { heightPx: 130 },
    obstacleMonster: { heightPx: 190 },
    trampoline: { heightPx: 160 }
  };

  function spriteFor(sprites, e) {
    if (e.kind === "carrot") return sprites.carrot;
    if (e.kind === "trampoline") return sprites.ramp;
    if (e.kind === "obstacleMonster") return sprites.monster;
    return sprites.carrot;
  }

  // ---------------------------------------------------------- SceneEngine
  function SceneEngine(container, callbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.entities = [];
    this.lane = 1;
    this.laneFrom = LANE_OFFSET[1]; this.laneTo = LANE_OFFSET[1]; this.laneBaseX = LANE_OFFSET[1];
    this.laneSwitching = false; this.tiltZ = 0;
    this.isJumping = false; this.jumpDuration = JUMP_MS; this.jumpPeakHeight = JUMP_HEIGHT; this.jumpY = 0; this.squash = 1;
    this.speed = BASE_DEPTH_SPEED; this.elapsed = 0; this.timeLeft = PROMO.roundSeconds;
    this.carrots = 0; this.lives = PROMO.lives; this.invulnerableUntil = 0; this.cameraShake = 0;
    this.hitShakeStart = 0; this.hitShakeDuration = 420;
    this.sledTrail = []; this.trailCooldown = 0;
    this.bursts = [];
    this.snowParticles = [];
    this.spraySparks = []; this.spraySparkCooldown = 0;
    this.slideSound = null;
    this.trackScrollOffset = 0;
    this.spawnCooldown = 0.6; this.running = false; this.paused = false; this.rafId = 0; this.lastFrameTime = 0;
    this.gameOverFired = false; this.disposed = false;
    this.onPauseRequested = null;
    this.entityIdCounter = 1;
  }

  SceneEngine.prototype.init = function () {
    var self = this;
    this.canvas = document.createElement("canvas");
    this.canvas.style.touchAction = "none";
    this.canvas.style.display = "block";
    this.canvas.style.width = "100%";
    this.canvas.style.height = "100%";
    this.container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext("2d");

    this.handleResize();
    this.setupSnowParticles();

    return loadAllSprites().then(function (sprites) {
      self.sprites = sprites;

      try {
        self.detachInput = attachInputHandlers(self.canvas, {
          onAction: function (a) { self.handleAction(a); }
        });
      } catch (err) {
        console.error("MONTO: attachInputHandlers failed", err);
      }

      try {
        if (typeof ResizeObserver !== "undefined") {
          self.resizeObserver = new ResizeObserver(function () { self.handleResize(); });
          self.resizeObserver.observe(self.container);
        } else {
          self._onWindowResize = function () { self.handleResize(); };
          window.addEventListener("resize", self._onWindowResize);
        }
      } catch (err) {
        console.error("MONTO: resize observer failed", err);
      }

      self.render();

      if (self.disposed) { self.teardown(); }
    }).catch(function (err) {
      // Навіть якщо щось у ініціалізації не вдалось, не лишаємо гравця
      // перед порожнім екраном — показуємо хоч що можемо.
      console.error("MONTO: engine init failed, starting anyway", err);
      self.sprites = self.sprites || null;
    });
  };

  SceneEngine.prototype.computeView = function () {
    var w = this.cssW, h = this.cssH;
    return { w: w, h: h, cx: w / 2, horizonY: h * 0.3, groundY: h * 0.9 };
  };

  SceneEngine.prototype.handleResize = function () {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var cw = this.container.clientWidth || 1, ch = this.container.clientHeight || 1;
    this.canvas.width = Math.round(cw * dpr);
    this.canvas.height = Math.round(ch * dpr);
    this.cssW = cw; this.cssH = ch;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.view = this.computeView();
  };

  SceneEngine.prototype.setupSnowParticles = function () {
    var count = 90;
    for (var i = 0; i < count; i++) {
      this.snowParticles.push({
        x: Math.random(), y: Math.random(),
        r: 1 + Math.random() * 2.4,
        vy: 0.025 + Math.random() * 0.05,
        sway: Math.random() * Math.PI * 2
      });
    }
  };

  SceneEngine.prototype.handleAction = function (action) {
    if (action === "pause") { if (this.onPauseRequested) this.onPauseRequested(); return; }
    if (!this.running || this.paused) return;
    if (action === "left" && this.lane > 0 && !this.laneSwitching) this.changeLane(this.lane - 1);
    else if (action === "right" && this.lane < 2 && !this.laneSwitching) this.changeLane(this.lane + 1);
    else if (action === "jump" && !this.isJumping) { this.startJump(JUMP_MS, JUMP_HEIGHT); sndJump(); }
  };

  SceneEngine.prototype.changeLane = function (next) {
    var direction = Math.sign(LANE_OFFSET[next] - this.laneBaseX) || 1;
    this.laneFrom = this.laneBaseX;
    this.lane = next;
    this.laneTo = LANE_OFFSET[next];
    this.laneSwitching = true;
    this.laneSwitchStart = performance.now();
    if (!this.isJumping) {
      var p = project(this.view, DEPTH_CATCH, this.laneBaseX);
      this.spawnSpray(p.x, p.y, p.scale, 10, -direction, 1.4);
    }
  };

  SceneEngine.prototype.startJump = function (durationMs, heightOverride) {
    this.isJumping = true;
    this.jumpStart = performance.now();
    this.jumpDuration = durationMs;
    this.jumpPeakHeight = heightOverride || JUMP_HEIGHT;
  };

  SceneEngine.prototype.start = function () {
    this.running = true; this.paused = false; this.gameOverFired = false;
    this.lastFrameTime = performance.now();
    if (this.slideSound) this.slideSound.stop();
    this.slideSound = startSlideLoop();
    this.loop();
  };
  SceneEngine.prototype.pause = function () {
    this.paused = true;
    if (this.slideSound) this.slideSound.setIntensity(0);
  };
  SceneEngine.prototype.resume = function () { this.paused = false; this.lastFrameTime = performance.now(); };

  SceneEngine.prototype.restart = function () {
    this.clearEntities();
    this.sledTrail = []; this.bursts = [];
    this.spraySparks = []; this.spraySparkCooldown = 0;
    this.carrots = 0; this.lives = PROMO.lives; this.timeLeft = PROMO.roundSeconds;
    this.speed = BASE_DEPTH_SPEED; this.elapsed = 0; this.spawnCooldown = 0.6; this.invulnerableUntil = 0;
    this.hitShakeStart = 0;
    this.lane = 1; this.laneFrom = LANE_OFFSET[1]; this.laneTo = LANE_OFFSET[1]; this.laneBaseX = LANE_OFFSET[1];
    this.laneSwitching = false;
    this.isJumping = false; this.jumpY = 0; this.squash = 1;
    this.callbacks.onCarrotsChange(0);
    this.callbacks.onLivesChange(this.lives);
    this.callbacks.onTimeChange(this.timeLeft);
    this.start();
  };

  SceneEngine.prototype.clearEntities = function () { this.entities = []; };

  SceneEngine.prototype.dispose = function () {
    this.disposed = true;
    if (!this.ctx) return;
    this.teardown();
  };

  SceneEngine.prototype.teardown = function () {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    if (this.slideSound) { this.slideSound.stop(); this.slideSound = null; }
    if (this.detachInput) this.detachInput();
    if (this.resizeObserver) this.resizeObserver.disconnect();
    this.clearEntities();
    if (this.canvas && this.canvas.parentElement === this.container) {
      this.container.removeChild(this.canvas);
    }
  };

  SceneEngine.prototype.loop = function () {
    var self = this;
    if (!this.running) return;
    this.rafId = requestAnimationFrame(function () { self.loop(); });
    var now = performance.now();
    var dt = Math.min((now - this.lastFrameTime) / 1000, 0.05);
    this.lastFrameTime = now;
    if (!this.paused) this.update(dt, now);
    this.render(dt);
  };

  SceneEngine.prototype.update = function (dt, now) {
    this.elapsed += dt;
    this.speed = Math.min(MAX_DEPTH_SPEED, BASE_DEPTH_SPEED + this.elapsed * DEPTH_SPEED_RAMP);
    this.timeLeft = Math.max(0, this.timeLeft - dt);
    this.callbacks.onTimeChange(Math.ceil(this.timeLeft));

    this.updateLaneAndTilt(now);
    this.updateJump(now);
    this.updateSledTrail(dt);
    this.updateContinuousSpray(dt);
    this.updateSprayParticles(dt, now);
    this.updateBursts(now);
    this.updateSnowParticles(dt);
    this.trackScrollOffset += this.speed * dt;
    this.updateSpawning(dt);
    this.updateEntities(dt, now);

    var speedRatio = (this.speed - BASE_DEPTH_SPEED) / (MAX_DEPTH_SPEED - BASE_DEPTH_SPEED);
    if (this.slideSound) this.slideSound.setIntensity(this.isJumping ? 0 : 0.35 + speedRatio * 0.65);

    if (this.cameraShake > 0) this.cameraShake = Math.max(0, this.cameraShake - dt);

    if (this.timeLeft <= 0) this.endGame("time");
    else if (this.lives <= 0) this.endGame("lives");
  };

  SceneEngine.prototype.updateLaneAndTilt = function (now) {
    if (this.laneSwitching) {
      var t = Math.min(1, (now - this.laneSwitchStart) / LANE_SWITCH_MS);
      var eased = easeOutCubic(t);
      this.laneBaseX = this.laneFrom + (this.laneTo - this.laneFrom) * eased;
      var direction = Math.sign(this.laneTo - this.laneFrom);
      this.tiltZ = -direction * Math.sin(t * Math.PI) * 0.32;
      if (t >= 1) { this.laneSwitching = false; this.tiltZ = 0; }
    } else {
      this.laneBaseX = this.laneTo;
    }
  };

  SceneEngine.prototype.updateJump = function (now) {
    if (this.isJumping) {
      var t = Math.min(1, (now - this.jumpStart) / this.jumpDuration);
      this.jumpY = Math.sin(t * Math.PI) * this.jumpPeakHeight;
      if (t >= 1) {
        this.isJumping = false; this.jumpY = 0; this.squash = 0.78;
        var big = this.jumpPeakHeight >= TRAMPOLINE_JUMP_HEIGHT;
        this.spawnLandingBurst(big);
        sndLanding(big);
      }
    }
    this.squash += (1 - this.squash) * Math.min(1, 10 / 60);
  };

  SceneEngine.prototype.updateSledTrail = function (dt) {
    this.trailCooldown -= dt;
    if (this.trailCooldown <= 0 && !this.isJumping) {
      this.trailCooldown = this.laneSwitching ? 0.02 : 0.04;
      this.sledTrail.push({
        dx: (Math.random() - 0.5) * (this.laneSwitching ? 0.05 : 0.025),
        y: 0, start: performance.now(), life: this.laneSwitching ? 560 : 420
      });
    }
    var now = performance.now();
    for (var i = this.sledTrail.length - 1; i >= 0; i--) {
      if (now - this.sledTrail[i].start >= this.sledTrail[i].life) this.sledTrail.splice(i, 1);
    }
  };

  SceneEngine.prototype.spawnSpray = function (x, y, scale, count, biasX, strength) {
    strength = strength || 1;
    for (var i = 0; i < count; i++) {
      var side = Math.random() < 0.5 ? -1 : 1;
      var spread = (40 + Math.random() * 70) * scale * strength;
      this.spraySparks.push({
        x: x + side * (6 + Math.random() * 10) * scale,
        y: y - Math.random() * 6 * scale,
        vx: side * spread + biasX * 90 * scale * strength,
        vy: -(50 + Math.random() * 70) * scale * strength,
        start: performance.now(),
        life: 300 + Math.random() * 220,
        size: (2 + Math.random() * 3) * scale
      });
    }
  };

  SceneEngine.prototype.updateSprayParticles = function (dt, now) {
    for (var i = this.spraySparks.length - 1; i >= 0; i--) {
      var s = this.spraySparks[i];
      if (now - s.start >= s.life) { this.spraySparks.splice(i, 1); continue; }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 460 * dt;
    }
  };

  SceneEngine.prototype.updateContinuousSpray = function (dt) {
    this.spraySparkCooldown -= dt;
    if (this.isJumping || !this.running) return;
    if (this.spraySparkCooldown > 0) return;
    this.spraySparkCooldown = 0.045;
    var p = project(this.view, DEPTH_CATCH, this.laneBaseX);
    this.spawnSpray(p.x, p.y, p.scale, 2, 0, 0.6);
  };

  SceneEngine.prototype.spawnLandingBurst = function (big) {
    var p = project(this.view, DEPTH_CATCH, this.laneBaseX);
    this.spawnSpray(p.x, p.y, p.scale, big ? 26 : 12, 0, big ? 1.8 : 1);
  };

  SceneEngine.prototype.updateBursts = function (now) {
    for (var i = this.bursts.length - 1; i >= 0; i--) {
      if (now - this.bursts[i].start >= this.bursts[i].life) this.bursts.splice(i, 1);
    }
  };

  SceneEngine.prototype.updateSnowParticles = function (dt) {
    for (var i = 0; i < this.snowParticles.length; i++) {
      var p = this.snowParticles[i];
      p.y += p.vy * dt;
      p.sway += dt * 0.8;
      if (p.y > 1.05) { p.y = -0.05; p.x = Math.random(); }
    }
  };

  SceneEngine.prototype.updateSpawning = function (dt) {
    this.spawnCooldown -= dt;
    if (this.spawnCooldown <= 0) {
      this.spawnWave();
      this.spawnCooldown = SPAWN_MIN + Math.random() * (SPAWN_MAX - SPAWN_MIN);
    }
  };

  SceneEngine.prototype.spawnWave = function () {
    var roll = Math.random();
    if (roll < 0.48) this.spawnObstacleWeave();
    else if (roll < 0.7) this.spawnTrampolineWave();
    else this.spawnCarrotRow();
  };

  SceneEngine.prototype.markMonsterMoving = function (entity) {
    entity.moving = true;
    entity.moveDir = entity.lane === 2 ? -1 : (entity.lane === 0 ? 1 : (Math.random() < 0.5 ? 1 : -1));
    entity.movePhase = Math.random() * Math.PI * 2;
  };

  SceneEngine.prototype.spawnObstacleWeave = function () {
    var blockedLane = Math.floor(Math.random() * 3);
    var blocker = this.spawnEntity("obstacleMonster", blockedLane, 0);
    this.markMonsterMoving(blocker);
    var freeLanes = [0, 1, 2].filter(function (lane) { return lane !== blockedLane; });
    var carrotLane = freeLanes[Math.floor(Math.random() * freeLanes.length)];
    if (Math.random() < 0.45) this.spawnEntity("carrot", carrotLane, (Math.random() * 0.06 - 0.03));
  };

  SceneEngine.prototype.spawnTrampolineWave = function () {
    var lane = Math.floor(Math.random() * 3);
    this.spawnEntity("trampoline", lane, 0);
    for (var i = 0; i < 3; i++) this.spawnEntity("carrot", lane, -0.1 - i * 0.09);
  };

  SceneEngine.prototype.spawnCarrotRow = function () {
    // Навмисно НЕ у всіх трьох смугах одразу — інакше морква ловиться
    // пасивно в будь-якій смузі без жодного керування гравцем.
    var lane = Math.floor(Math.random() * 3);
    this.spawnEntity("carrot", lane, 0);
    if (Math.random() < 0.4) {
      var otherLane = (lane + (Math.random() < 0.5 ? 1 : 2)) % 3;
      this.spawnEntity("carrot", otherLane, (Math.random() * 0.05 - 0.025));
    }
  };

  SceneEngine.prototype.spawnEntity = function (kind, lane, depth) {
    var entity = {
      id: this.entityIdCounter++, kind: kind, lane: lane, depth: depth, resolved: false,
      bobPhase: Math.random() * Math.PI * 2
    };
    this.entities.push(entity);
    return entity;
  };

  SceneEngine.prototype.updateEntities = function (dt, now) {
    var remaining = [];
    for (var i = 0; i < this.entities.length; i++) {
      var e = this.entities[i];
      e.depth += this.speed * dt;

      var laneOffset = LANE_OFFSET[e.lane];
      if (e.kind === "obstacleMonster" && e.moving) {
        var raw = Math.sin(this.elapsed * 1.6 + e.movePhase);
        var tSwing = (raw + 1) / 2;
        var amp = 0.9;
        laneOffset = LANE_OFFSET[e.lane] + (e.moveDir >= 0 ? tSwing * amp : -tSwing * amp);
      }
      e.laneOffsetCurrent = laneOffset;

      if (!e.resolved && Math.abs(e.depth - DEPTH_CATCH) < CATCH_WINDOW &&
        Math.abs(laneOffset - this.laneBaseX) < COLLIDE_LANE_THRESHOLD) {
        this.resolveCollision(e, now);
      }

      var removeNow = e.depth > DEPTH_DESPAWN || (e.resolved && e.kind !== "trampoline");
      if (!removeNow) remaining.push(e);
    }
    this.entities = remaining;
  };

  SceneEngine.prototype.resolveCollision = function (e, now) {
    if (e.kind === "carrot") {
      e.resolved = true;
      this.carrots += CARROT_VALUE;
      this.callbacks.onCarrotsChange(this.carrots);
      this.spawnBurst(e);
      sndCarrot();
    } else if (e.kind === "trampoline") {
      e.resolved = true;
      this.startJump(TRAMPOLINE_JUMP_MS, TRAMPOLINE_JUMP_HEIGHT);
      sndTrampoline();
    } else {
      var airborne = this.jumpY > AIRBORNE_CLEAR;
      if (airborne || now < this.invulnerableUntil) { e.resolved = true; return; }
      e.resolved = true;
      this.lives -= 1;
      this.invulnerableUntil = now + INVULNERABLE_MS;
      this.cameraShake = 0.35;
      this.hitShakeStart = now;
      sndHit();
      this.callbacks.onLivesChange(Math.max(0, this.lives));
    }
  };

  SceneEngine.prototype.spawnBurst = function (e) {
    var p = project(this.view, DEPTH_CATCH, e.laneOffsetCurrent);
    this.bursts.push({ x: p.x, y: p.y, start: performance.now(), life: 320 });
  };

  SceneEngine.prototype.endGame = function (reason) {
    if (this.gameOverFired) return;
    this.gameOverFired = true;
    this.running = false;
    cancelAnimationFrame(this.rafId);
    if (this.slideSound) { this.slideSound.stop(); this.slideSound = null; }
    this.callbacks.onGameOver({ carrots: this.carrots, reason: reason });
  };

  // ---------------------------------------------------------- рендер (Canvas2D)
  SceneEngine.prototype.render = function () {
    var ctx = this.ctx, view = this.view;
    if (!ctx || !view || !this.sprites) return;

    ctx.clearRect(0, 0, view.w, view.h);
    drawCover(ctx, this.sprites.bgCity.img, 0, 0, view.w, view.h);

    ctx.save();
    if (this.cameraShake > 0) {
      ctx.translate((Math.random() - 0.5) * this.cameraShake * 10, (Math.random() - 0.5) * this.cameraShake * 7);
    }

    this.renderRoad(ctx, view);

    var sorted = this.entities.slice().sort(function (a, b) { return a.depth - b.depth; });
    for (var i = 0; i < sorted.length; i++) this.renderEntity(ctx, view, sorted[i]);

    this.renderSledTrail(ctx, view);
    this.renderSpray(ctx);
    this.renderPlayer(ctx, view);
    this.renderBursts(ctx, view);

    ctx.restore();

    this.renderSnow(ctx, view);
  };

  SceneEngine.prototype.renderRoad = function (ctx, view) {
    var roadTop = view.horizonY;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, roadTop, view.w, view.h - roadTop);
    ctx.clip();

    var laneLines = [-0.5, 0.5];
    var dashLen = 0.07, gapLen = 0.07;
    var cycle = dashLen + gapLen;
    var offset = (this.trackScrollOffset * 0.14) % cycle;
    for (var li = 0; li < laneLines.length; li++) {
      for (var t = -offset; t < 1.02; t += cycle) {
        var t0 = Math.max(0, t), t1 = Math.min(1, t + dashLen);
        if (t1 <= t0) continue;
        var p0 = project(view, t0, laneLines[li]);
        var p1 = project(view, t1, laneLines[li]);
        ctx.strokeStyle = "rgba(140,210,255,0.55)";
        ctx.lineWidth = Math.max(1, 3 * ((p0.scale + p1.scale) / 2));
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    }

    var streakCycle = 0.22;
    var sOffset = (this.trackScrollOffset * 0.5) % streakCycle;
    [-0.78, 0, 0.78].forEach(function (lane) {
      for (var t = -sOffset; t < 1.05; t += streakCycle) {
        var tt = t + sOffset * 0.3;
        if (tt < 0.08 || tt > 1.02) continue;
        var p = project(view, tt, lane);
        var p2 = project(view, Math.max(0, tt - 0.05), lane);
        ctx.strokeStyle = "rgba(255,255,255,0.4)";
        ctx.lineWidth = Math.max(1, 2.5 * p.scale);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y); ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
    });

    ctx.restore();
  };

  SceneEngine.prototype.renderShadow = function (ctx, x, y, w) {
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = "#050a14";
    ctx.beginPath();
    ctx.ellipse(x, y, w * 0.42, w * 0.11, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  SceneEngine.prototype.renderEntity = function (ctx, view, e) {
    var p = project(view, e.depth, e.laneOffsetCurrent);
    var visual = ENTITY_VISUAL[e.kind];
    var sprite = spriteFor(this.sprites, e);
    var targetH = visual.heightPx * p.scale;
    var targetW = targetH * (sprite.w / sprite.h);

    this.renderShadow(ctx, p.x, p.y + targetH * 0.06, targetW);

    var bob = 0, spinScaleX = 1;
    if (e.kind === "carrot") {
      bob = Math.sin(this.elapsed * 3 + e.bobPhase) * targetH * 0.06;
      spinScaleX = Math.cos(this.elapsed * 2.2 + e.bobPhase);
      if (Math.abs(spinScaleX) < 0.18) spinScaleX = spinScaleX < 0 ? -0.18 : 0.18;
    } else if (e.kind === "obstacleMonster") {
      bob = Math.abs(Math.sin(this.elapsed * 4 + e.bobPhase)) * targetH * -0.05;
    }

    if (e.kind === "carrot") {
      var glowCx = p.x, glowCy = p.y + bob - targetH * 0.42;
      var glowR = targetW * 0.68;
      var glow = ctx.createRadialGradient(glowCx, glowCy, 0, glowCx, glowCy, glowR);
      glow.addColorStop(0, "rgba(255,205,110,0.5)");
      glow.addColorStop(1, "rgba(255,205,110,0)");
      ctx.save();
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(glowCx, glowCy, glowR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      var sparklePts = [[-0.34, -0.3], [0.32, -0.08], [-0.12, 0.32]];
      var elapsed = this.elapsed, bobPhase = e.bobPhase;
      sparklePts.forEach(function (pt, idx) {
        var twinkle = (Math.sin(elapsed * 4.2 + bobPhase + idx * 2.1) + 1) / 2;
        if (twinkle < 0.55) return;
        ctx.save();
        ctx.globalAlpha = (twinkle - 0.55) / 0.45;
        ctx.fillStyle = "#fff6c8";
        ctx.beginPath();
        ctx.arc(glowCx + pt[0] * targetW, glowCy + pt[1] * targetH, Math.max(1.2, targetH * 0.03), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });
    }

    ctx.save();
    ctx.translate(p.x, p.y + bob - targetH / 2);
    ctx.scale(spinScaleX, 1);
    ctx.drawImage(sprite.img, -targetW / 2, -targetH / 2, targetW, targetH);
    ctx.restore();
  };

  SceneEngine.prototype.renderSledTrail = function (ctx, view) {
    var playerP = project(view, DEPTH_CATCH, this.laneBaseX);
    var now = performance.now();
    for (var i = 0; i < this.sledTrail.length; i++) {
      var p = this.sledTrail[i];
      var t = (now - p.start) / p.life;
      if (t >= 1) continue;
      var r = (8 + t * 22) * playerP.scale;
      ctx.save();
      ctx.globalAlpha = (1 - t * t) * 0.8;
      ctx.fillStyle = "#f3f8ff";
      ctx.beginPath();
      ctx.ellipse(
        playerP.x + p.dx * view.w,
        playerP.y + view.h * 0.03 + t * view.h * 0.05,
        r, r * 0.6, 0, 0, Math.PI * 2
      );
      ctx.fill();
      ctx.restore();
    }
  };

  SceneEngine.prototype.renderSpray = function (ctx) {
    var now = performance.now();
    for (var i = 0; i < this.spraySparks.length; i++) {
      var s = this.spraySparks[i];
      var t = (now - s.start) / s.life;
      if (t >= 1) continue;
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.85;
      ctx.fillStyle = "#f7fbff";
      ctx.beginPath();
      ctx.ellipse(s.x, s.y, s.size * (1 - t * 0.4), s.size * 0.7 * (1 - t * 0.4), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  };

  SceneEngine.prototype.renderPlayer = function (ctx, view) {
    var base = project(view, DEPTH_CATCH, this.laneBaseX);
    var now = performance.now();
    var hitT = this.hitShakeStart ? (now - this.hitShakeStart) / this.hitShakeDuration : 2;
    var wobbleXpx = 0, wobbleRot = 0;
    if (hitT < 1) {
      var decay = 1 - hitT;
      wobbleRot = Math.sin(hitT * 42) * 0.26 * decay;
      wobbleXpx = Math.sin(hitT * 58) * view.w * 0.02 * decay;
    }

    var sprite = this.sprites.bunny;
    var baseH = 230 * base.scale;
    var baseW = baseH * (sprite.w / sprite.h);

    var ridePhase = this.elapsed * 6.5;
    var rideActive = this.running && !this.isJumping;
    var rideBob = rideActive ? Math.sin(ridePhase) * baseH * 0.022 : 0;
    var rideRock = rideActive ? Math.sin(ridePhase + 0.6) * 0.045 : 0;
    var ridePulse = rideActive ? 1 + Math.sin(ridePhase) * 0.02 : 1;

    var screenX = base.x + wobbleXpx;
    var screenY = base.y - this.jumpY * view.h + rideBob;

    var invuln = now < this.invulnerableUntil;
    var visible = invuln ? Math.sin(now * 0.025) > 0 : true;
    if (!visible) return;

    var lean = this.isJumping ? -0.08 : 0;
    ctx.save();
    ctx.translate(screenX, screenY - baseH / 2);
    ctx.rotate(this.tiltZ + wobbleRot + lean + rideRock);
    var squashNow = this.squash * ridePulse;
    var sx = (1 / Math.sqrt(squashNow));
    var sy = squashNow;
    ctx.scale(sx, sy);
    ctx.drawImage(sprite.img, -baseW / 2, -baseH / 2, baseW, baseH);
    ctx.restore();
  };

  SceneEngine.prototype.renderBursts = function (ctx, view) {
    var now = performance.now();
    for (var i = 0; i < this.bursts.length; i++) {
      var b = this.bursts[i];
      var t = (now - b.start) / b.life;
      if (t >= 1) continue;
      var r = (6 + t * 26);
      ctx.save();
      ctx.globalAlpha = 1 - t;
      ctx.strokeStyle = "#ffb070";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  };

  SceneEngine.prototype.renderSnow = function (ctx, view) {
    ctx.save();
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    for (var i = 0; i < this.snowParticles.length; i++) {
      var p = this.snowParticles[i];
      var x = (p.x * view.w) + Math.sin(p.sway) * 14;
      var y = p.y * view.h;
      ctx.beginPath();
      ctx.arc(x, y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  // ---------------------------------------------------------- керування (свайпи+клавіші)
  function attachInputHandlers(target, cb) {
    var onAction = cb.onAction;
    var startX = 0, startY = 0, startT = 0, tracking = false, activePointerId = null;
    var SWIPE_MIN = 28, SWIPE_MAX_MS = 700;

    function onPointerDown(e) {
      if (activePointerId !== null) return;
      activePointerId = e.pointerId; tracking = true;
      startX = e.clientX; startY = e.clientY; startT = performance.now();
    }
    function onPointerMove(e) {
      if (!tracking || e.pointerId !== activePointerId) return;
      e.preventDefault();
    }
    function finishSwipe(e) {
      if (!tracking || e.pointerId !== activePointerId) return;
      tracking = false; activePointerId = null;
      var dx = e.clientX - startX, dy = e.clientY - startY;
      var dt = performance.now() - startT;
      if (dt > SWIPE_MAX_MS) return;
      var absX = Math.abs(dx), absY = Math.abs(dy);
      if (absX < SWIPE_MIN && absY < SWIPE_MIN) return;
      if (absY > absX) { if (dy < 0) onAction("jump"); }
      else onAction(dx > 0 ? "right" : "left");
    }
    function onPointerCancel() { tracking = false; activePointerId = null; }
    function onKeyDown(e) {
      switch (e.code) {
        case "ArrowLeft": case "KeyA": e.preventDefault(); onAction("left"); break;
        case "ArrowRight": case "KeyD": e.preventDefault(); onAction("right"); break;
        case "ArrowUp": case "KeyW": case "Space": e.preventDefault(); onAction("jump"); break;
        case "KeyP": case "Escape": e.preventDefault(); onAction("pause"); break;
      }
    }

    target.addEventListener("pointerdown", onPointerDown, { passive: true });
    target.addEventListener("pointermove", onPointerMove, { passive: false });
    target.addEventListener("pointerup", finishSwipe, { passive: true });
    target.addEventListener("pointercancel", onPointerCancel, { passive: true });
    window.addEventListener("keydown", onKeyDown);

    return function () {
      target.removeEventListener("pointerdown", onPointerDown);
      target.removeEventListener("pointermove", onPointerMove);
      target.removeEventListener("pointerup", finishSwipe);
      target.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("keydown", onKeyDown);
    };
  }

  // ---------------------------------------------------------- DOM / екрани
  var el = {
    start: document.getElementById("start-screen"),
    end: document.getElementById("end-screen"),
    gameRoot: document.getElementById("game-root"),
    hudBar: document.getElementById("hud-bar"),
    pauseOverlay: document.getElementById("pause-overlay"),
    carrotsVal: document.getElementById("hud-carrots-val"),
    timerVal: document.getElementById("hud-timer-val"),
    livesWrap: document.getElementById("hud-lives"),
    btnPlay: document.getElementById("btn-play"),
    btnPause: document.getElementById("btn-pause"),
    btnRestart: document.getElementById("btn-restart"),
    btnResume: document.getElementById("btn-resume"),
    btnRestart2: document.getElementById("btn-restart-2"),
    btnPlayAgain: document.getElementById("btn-play-again"),
    btnCopy: document.getElementById("btn-copy"),
    endTitle: document.getElementById("end-title"),
    endCarrots: document.getElementById("end-carrots"),
    promoTierLabel: document.getElementById("promo-tier-label"),
    promoDiscount: document.getElementById("promo-discount"),
    promoCode: document.getElementById("promo-code"),
    bunnyImg: document.getElementById("bunny-preview-img")
  };

  var engine = null;
  var paused = false;

  function renderLives(lives) {
    var html = "";
    for (var i = 0; i < PROMO.lives; i++) {
      html += '<span class="life-dot ' + (i < lives ? "alive" : "lost") + '">' + (i < lives ? "🐾" : "·") + "</span>";
    }
    el.livesWrap.innerHTML = html;
  }

  function startRound() {
    ensureAudio();
    el.start.classList.add("hidden");
    el.end.classList.add("hidden");
    el.gameRoot.classList.remove("hidden");
    el.hudBar.classList.remove("hidden");
    el.pauseOverlay.classList.add("hidden");
    paused = false;

    el.carrotsVal.textContent = "0";
    el.timerVal.textContent = PROMO.roundSeconds + "с";
    renderLives(PROMO.lives);

    if (engine) {
      engine.dispose();
      el.gameRoot.innerHTML = "";
    }
    engine = new SceneEngine(el.gameRoot, {
      onCarrotsChange: function (n) { el.carrotsVal.textContent = String(n); },
      onLivesChange: function (n) { renderLives(n); },
      onTimeChange: function (n) { el.timerVal.textContent = n + "с"; },
      onGameOver: function (result) { showEndScreen(result); }
    });
    engine.onPauseRequested = togglePause;
    engine.init().then(function () {
      try { engine.start(); } catch (err) { console.error("MONTO: engine.start failed", err); }
    }).catch(function (err) {
      console.error("MONTO: engine.init rejected", err);
    });
  }

  function togglePause() {
    paused = !paused;
    if (paused) { engine.pause(); el.pauseOverlay.classList.remove("hidden"); }
    else { engine.resume(); el.pauseOverlay.classList.add("hidden"); }
  }

  function restartRound() {
    paused = false;
    el.pauseOverlay.classList.add("hidden");
    if (engine) engine.restart();
  }

  function showEndScreen(result) {
    el.gameRoot.classList.add("hidden");
    el.hudBar.classList.add("hidden");
    el.pauseOverlay.classList.add("hidden");
    el.end.classList.remove("hidden");
    el.endTitle.textContent = result.reason === "time" ? "Час вийшов!" : "Раунд завершено!";
    el.endCarrots.textContent = String(result.carrots);
    var tier = getPromoTier(result.carrots);
    el.promoTierLabel.textContent = tier.label + " рівень";
    el.promoDiscount.textContent = tier.discountText;
    el.promoCode.textContent = tier.code;
    el.btnCopy.textContent = "Скопіювати промокод";
  }

  el.bunnyImg.addEventListener("error", function () {
    el.bunnyImg.style.display = "none";
    el.bunnyImg.insertAdjacentHTML("afterend", '<span style="font-size:72px;">🐰</span>');
  });

  el.btnPlay.addEventListener("click", startRound);
  el.btnPause.addEventListener("click", togglePause);
  el.btnRestart.addEventListener("click", restartRound);
  el.btnResume.addEventListener("click", togglePause);
  el.btnRestart2.addEventListener("click", restartRound);
  el.btnPlayAgain.addEventListener("click", startRound);
  el.btnCopy.addEventListener("click", function () {
    var code = el.promoCode.textContent;
    function done() {
      el.btnCopy.textContent = "Скопійовано ✓";
      setTimeout(function () { el.btnCopy.textContent = "Скопіювати промокод"; }, 2000);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(done).catch(function () {});
    }
  });
})();
