const $ = (id) => document.getElementById(id);

const state = {
  permissionGranted: false,
  recording: false,
  tripId: null,
  startTime: null,
  endTime: null,
  lastMotionAt: null,
  baseline: { x: 0, y: 0, z: 0 },
  latest: { x: 0, y: 0, z: 0, long: 0, lat: 0, vert: 0, jerk: 0 },
  lastAccel: null,
  samples: 0,
  speedKmh: null,
  maxSpeed: 0,
  maxJerk: 0,
  score: 100,
  events: [],
  eventCooldown: {},
  wave: [],
  radar: {
    points: [],
    heat: new Map(),
    lastDraw: 0
  },
  geoWatchId: null,
  report: null
};

const thresholds = {
  harshAccel: 2.5,
  harshBrake: -3.0,
  sharpTurn: 3.0,
  bump: 4.0,
  jerk: 7.0,
  cooldownMs: 1800
};

function nowIso() { return new Date().toISOString(); }
function fmt(n, digits = 2) { return Number.isFinite(n) ? n.toFixed(digits) : '--'; }
function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

function makeTripId() {
  return `P110-${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0,14)}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
}

async function requestSensors() {
  try {
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      const res = await DeviceMotionEvent.requestPermission();
      state.permissionGranted = res === 'granted';
    } else {
      state.permissionGranted = true;
    }
    if (state.permissionGranted) {
      window.addEventListener('devicemotion', onMotion, { passive: true });
      $('sensorNote').textContent = '感測器已啟用。請先讓手機靜止，按「校正靜止基準」，再開始紀錄。';
      $('statusText').textContent = '感測器待命';
    } else {
      $('sensorNote').textContent = '感測器權限未啟用。iPhone/iPad 請使用 Safari 並由按鈕觸發授權。';
    }
  } catch (err) {
    $('sensorNote').textContent = `感測器啟用失敗：${err.message}`;
  }
}

function startGeolocation() {
  if (!navigator.geolocation) return;
  state.geoWatchId = navigator.geolocation.watchPosition(pos => {
    const speed = pos.coords.speed;
    if (Number.isFinite(speed)) {
      state.speedKmh = Math.max(0, speed * 3.6);
      state.maxSpeed = Math.max(state.maxSpeed, state.speedKmh);
      $('speedNow').textContent = fmt(state.speedKmh, 1);
      $('maxSpeed').textContent = fmt(state.maxSpeed, 1);
    }
    state.latest.latlng = {
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracy: pos.coords.accuracy
    };
  }, err => {
    console.warn('Geolocation error', err);
  }, { enableHighAccuracy: true, maximumAge: 1200, timeout: 8000 });
}

function stopGeolocation() {
  if (state.geoWatchId !== null && navigator.geolocation) navigator.geolocation.clearWatch(state.geoWatchId);
  state.geoWatchId = null;
}

function getMotionVector(event) {
  const a = event.acceleration;
  const g = event.accelerationIncludingGravity;
  if (a && [a.x, a.y, a.z].some(Number.isFinite)) {
    return { x: a.x || 0, y: a.y || 0, z: a.z || 0, source: 'acceleration' };
  }
  if (g) {
    return {
      x: (g.x || 0) - state.baseline.x,
      y: (g.y || 0) - state.baseline.y,
      z: (g.z || 0) - state.baseline.z,
      source: 'accelerationIncludingGravity-baseline'
    };
  }
  return { x: 0, y: 0, z: 0, source: 'none' };
}

function mapAxes(x, y, z) {
  const mode = $('mountMode').value;
  switch (mode) {
    case 'screen_up_top_forward': return { long: -y, lat: x, vert: z };
    case 'screen_up_top_backward': return { long: y, lat: -x, vert: z };
    case 'screen_up_top_left': return { long: x, lat: y, vert: z };
    case 'screen_up_top_right': return { long: -x, lat: -y, vert: z };
    case 'raw_demo':
    default: return { long: y, lat: x, vert: z };
  }
}

function onMotion(event) {
  const t = performance.now();
  const v = getMotionVector(event);
  const mapped = mapAxes(v.x, v.y, v.z);
  let jerk = 0;
  if (state.lastAccel && state.lastMotionAt) {
    const dt = Math.max(0.01, (t - state.lastMotionAt) / 1000);
    const dLong = mapped.long - state.lastAccel.long;
    const dLat = mapped.lat - state.lastAccel.lat;
    const dVert = mapped.vert - state.lastAccel.vert;
    jerk = Math.sqrt(dLong*dLong + dLat*dLat + dVert*dVert) / dt;
  }
  state.lastMotionAt = t;
  state.lastAccel = mapped;
  state.latest = { ...state.latest, ...v, ...mapped, jerk };

  updateRealtimeDisplay();
  drawWave(mapped.long, mapped.lat, mapped.vert);
  updateImpactRadar(mapped.long, mapped.lat, mapped.vert);

  if (state.recording) {
    state.samples += 1;
    $('sampleCount').textContent = state.samples;
    state.maxJerk = Math.max(state.maxJerk, jerk);
    $('maxJerk').textContent = fmt(state.maxJerk, 1);
    detectEvents(mapped, jerk, t);
  }
}

function updateRealtimeDisplay() {
  $('longAccel').textContent = fmt(state.latest.long);
  $('latAccel').textContent = fmt(state.latest.lat);
  $('vertAccel').textContent = fmt(state.latest.vert);
  $('jerkNow').textContent = fmt(state.latest.jerk, 1);
}

function calibrate() {
  const note = [];
  let count = 0;
  let sum = { x: 0, y: 0, z: 0 };
  function collect(e) {
    const g = e.accelerationIncludingGravity;
    if (!g) return;
    sum.x += g.x || 0; sum.y += g.y || 0; sum.z += g.z || 0; count += 1;
  }
  window.addEventListener('devicemotion', collect, { passive: true });
  $('sensorNote').textContent = '校正中，請讓手機保持靜止約 2 秒。';
  setTimeout(() => {
    window.removeEventListener('devicemotion', collect);
    if (count > 0) {
      state.baseline = { x: sum.x / count, y: sum.y / count, z: sum.z / count };
      note.push(`已完成靜止基準校正，共 ${count} 筆樣本。`);
    } else {
      note.push('未取得校正樣本。請先啟用感測器。');
    }
    $('sensorNote').textContent = note.join('');
  }, 2000);
}

function detectEvents(a, jerk, t) {
  const absLat = Math.abs(a.lat);
  const absVert = Math.abs(a.vert);
  if (a.long > thresholds.harshAccel) addEvent('harsh_accel', 'driver', '急加速', a.long, t, '前後向加速度超過門檻');
  if (a.long < thresholds.harshBrake) addEvent('harsh_brake', 'driver', '急煞', Math.abs(a.long), t, '前後向負加速度超過門檻');
  if (absLat > thresholds.sharpTurn) addEvent('sharp_turn', 'driver', '急轉／急切車道', absLat, t, '左右向加速度超過門檻');
  if (absVert > thresholds.bump && jerk > thresholds.jerk) {
    const source = state.speedKmh && state.speedKmh > 35 ? 'mixed' : 'road';
    const title = source === 'mixed' ? '高速顛簸／路況應對事件' : '顛簸／疑似路面事件';
    addEvent('bump', source, title, absVert, t, '垂直震動與 jerk 同時偏高');
  }
}

function addEvent(type, source, title, severityValue, perfTime, reason) {
  const last = state.eventCooldown[type] || 0;
  if (perfTime - last < thresholds.cooldownMs) return;
  state.eventCooldown[type] = perfTime;

  const event = {
    id: `${type}-${Date.now()}`,
    trip_id: state.tripId,
    timestamp: nowIso(),
    event_type: type,
    event_source: source,
    title,
    severity: severityValue > 5 ? 'high' : severityValue > 3.5 ? 'medium' : 'low',
    reason,
    speed_kmh: Number.isFinite(state.speedKmh) ? Number(state.speedKmh.toFixed(1)) : null,
    longitudinal_accel: Number(state.latest.long.toFixed(3)),
    lateral_accel: Number(state.latest.lat.toFixed(3)),
    vertical_accel: Number(state.latest.vert.toFixed(3)),
    jerk: Number(state.latest.jerk.toFixed(3)),
    latitude: state.latest.latlng?.latitude || null,
    longitude: state.latest.latlng?.longitude || null
  };
  state.events.push(event);
  adjustScore(event);
  renderEvents();
  updateCounters();
}

function adjustScore(event) {
  const penalty = event.event_source === 'road' ? 1 : event.event_source === 'mixed' ? 3 : 5;
  state.score = clamp(state.score - penalty, 0, 100);
  $('comfortScore').textContent = Math.round(state.score);
}

function updateCounters() {
  $('cntAccel').textContent = state.events.filter(e => e.event_type === 'harsh_accel').length;
  $('cntBrake').textContent = state.events.filter(e => e.event_type === 'harsh_brake').length;
  $('cntTurn').textContent = state.events.filter(e => e.event_type === 'sharp_turn').length;
  $('cntBump').textContent = state.events.filter(e => e.event_type === 'bump').length;
}

function renderEvents() {
  const list = $('eventList');
  if (state.events.length === 0) {
    list.className = 'event-list empty';
    list.textContent = '尚無事件。';
    return;
  }
  list.className = 'event-list';
  list.innerHTML = state.events.slice().reverse().map(e => `
    <div class="event-item ${e.event_source}">
      <div class="event-title">${e.title}</div>
      <div class="event-meta">${new Date(e.timestamp).toLocaleTimeString()}｜來源：${sourceLabel(e.event_source)}｜速度：${e.speed_kmh ?? '--'} km/h｜強度：${e.severity}</div>
      <div class="event-meta">${e.reason}</div>
    </div>
  `).join('');
}

function sourceLabel(s) {
  return { driver: '駕駛行為', road: '路面狀況', mixed: '混合事件', unknown: '待判斷' }[s] || s;
}

function resetTripRuntime() {
  state.tripId = makeTripId();
  state.startTime = nowIso();
  state.endTime = null;
  state.samples = 0;
  state.events = [];
  state.eventCooldown = {};
  state.score = 100;
  state.maxSpeed = 0;
  state.maxJerk = 0;
  state.report = null;
  state.radar.points = [];
  state.radar.heat = new Map();
  $('comfortScore').textContent = '100';
  $('sampleCount').textContent = '0';
  $('maxSpeed').textContent = '0';
  $('maxJerk').textContent = '0';
  $('downloadBtn').disabled = true;
  updateCounters();
  renderEvents();
  $('tripReport').textContent = '紀錄中，停止後會產生行程報告。';
}

function startTrip() {
  if (!state.permissionGranted) {
    $('sensorNote').textContent = '請先按「啟用感測器」。';
    return;
  }
  resetTripRuntime();
  state.recording = true;
  $('statusText').textContent = '紀錄中';
  $('startBtn').disabled = true;
  $('stopBtn').disabled = false;
  startGeolocation();
}

async function stopTrip() {
  state.recording = false;
  state.endTime = nowIso();
  stopGeolocation();
  $('statusText').textContent = '已完成紀錄';
  $('startBtn').disabled = false;
  $('stopBtn').disabled = true;
  const durationSec = Math.round((new Date(state.endTime) - new Date(state.startTime)) / 1000);
  const report = {
    trip_id: state.tripId,
    project: 'P110 SmoothRide',
    driver_code: $('driverCode').value || null,
    vehicle_code: $('vehicleCode').value || null,
    mission_type: $('missionType').value,
    mount_mode: $('mountMode').value,
    start_time: state.startTime,
    end_time: state.endTime,
    duration_seconds: durationSec,
    sample_count: state.samples,
    comfort_score: Math.round(state.score),
    avg_speed_kmh: null,
    max_speed_kmh: Number(state.maxSpeed.toFixed(1)),
    max_jerk: Number(state.maxJerk.toFixed(2)),
    harsh_accel_count: state.events.filter(e => e.event_type === 'harsh_accel').length,
    harsh_brake_count: state.events.filter(e => e.event_type === 'harsh_brake').length,
    sharp_turn_count: state.events.filter(e => e.event_type === 'sharp_turn').length,
    bump_count: state.events.filter(e => e.event_type === 'bump').length,
    driver_event_count: state.events.filter(e => e.event_source === 'driver').length,
    road_event_count: state.events.filter(e => e.event_source === 'road').length,
    mixed_event_count: state.events.filter(e => e.event_source === 'mixed').length,
    events: state.events
  };
  state.report = report;
  $('tripReport').textContent = JSON.stringify(report, null, 2);
  $('downloadBtn').disabled = false;
  saveLocal(report);
  await trySaveSupabase(report);
}

function saveLocal(report) {
  const key = 'P110_SMOOTHRIDE_REPORTS';
  const old = JSON.parse(localStorage.getItem(key) || '[]');
  old.unshift(report);
  localStorage.setItem(key, JSON.stringify(old.slice(0, 20)));
}

async function trySaveSupabase(report) {
  const cfg = window.P110_CONFIG || {};
  if (!cfg.ENABLE_SUPABASE || !cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) {
    $('sensorNote').textContent = '報告已存入本機瀏覽器。Supabase 尚未啟用。';
    return;
  }
  try {
    const tripPayload = { ...report };
    delete tripPayload.events;
    const tripRes = await fetch(`${cfg.SUPABASE_URL}/rest/v1/p110_trips`, {
      method: 'POST',
      headers: {
        apikey: cfg.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${cfg.SUPABASE_ANON_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal'
      },
      body: JSON.stringify(tripPayload)
    });
    if (!tripRes.ok) throw new Error(`trip insert ${tripRes.status}`);
    if (report.events.length) {
      const evRes = await fetch(`${cfg.SUPABASE_URL}/rest/v1/p110_events`, {
        method: 'POST',
        headers: {
          apikey: cfg.SUPABASE_ANON_KEY,
          Authorization: `Bearer ${cfg.SUPABASE_ANON_KEY}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal'
        },
        body: JSON.stringify(report.events)
      });
      if (!evRes.ok) throw new Error(`event insert ${evRes.status}`);
    }
    $('sensorNote').textContent = '報告已成功上傳 Supabase。';
  } catch (err) {
    $('sensorNote').textContent = `Supabase 上傳失敗，已保留本機報告：${err.message}`;
  }
}

function downloadReport() {
  if (!state.report) return;
  const blob = new Blob([JSON.stringify(state.report, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${state.report.trip_id}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function clearScreen() {
  state.events = [];
  state.wave = [];
  state.radar.points = [];
  state.radar.heat = new Map();
  state.report = null;
  state.score = 100;
  $('comfortScore').textContent = '100';
  $('tripReport').textContent = '尚未產生行程報告。';
  $('downloadBtn').disabled = true;
  $('sampleCount').textContent = '0';
  updateCounters();
  renderEvents();
  drawWave(0,0,0);
  drawImpactRadar(0,0,0);
}


function drawWave(long, lat, vert) {
  state.wave.push({ long, lat, vert });
  if (state.wave.length > 140) state.wave.shift();
  const canvas = $('waveCanvas');
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0,0,w,h);
  ctx.fillStyle = 'rgba(2,6,23,0.92)';
  ctx.fillRect(0,0,w,h);
  ctx.strokeStyle = 'rgba(148,163,184,.18)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 5; i++) {
    const y = i * h / 5;
    ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(w,y); ctx.stroke();
  }
  drawLine(ctx, state.wave.map(p => p.long), w, h, '#38bdf8');
  drawLine(ctx, state.wave.map(p => p.lat), w, h, '#fbbf24');
  drawLine(ctx, state.wave.map(p => p.vert), w, h, '#a78bfa');
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '16px sans-serif';
  ctx.fillText('前後向', 18, 26);
  ctx.fillText('左右向', 98, 26);
  ctx.fillText('垂直', 178, 26);
}

function drawLine(ctx, values, w, h, color) {
  if (values.length < 2) return;
  const maxAbs = 7;
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.beginPath();
  values.forEach((v, i) => {
    const x = i * w / Math.max(1, values.length - 1);
    const y = h / 2 - clamp(v, -maxAbs, maxAbs) / maxAbs * (h * 0.42);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
}


function updateImpactRadar(long, lat, vert) {
  const magnitude2d = Math.sqrt(long * long + lat * lat);
  const thresholdToShow = 0.18;
  if (magnitude2d > thresholdToShow || Math.abs(vert) > 0.45) {
    const point = {
      long,
      lat,
      vert,
      magnitude: magnitude2d,
      born: performance.now()
    };
    state.radar.points.push(point);
    if (state.radar.points.length > 260) state.radar.points.shift();

    const maxG = 4.5;
    const nx = clamp(lat / maxG, -1, 1);
    const ny = clamp(-long / maxG, -1, 1); // 煞車為上方，加速為下方
    const gx = Math.round((nx + 1) * 12);
    const gy = Math.round((ny + 1) * 12);
    const key = `${gx}:${gy}`;
    const old = state.radar.heat.get(key) || { x: nx, y: ny, count: 0, energy: 0, last: 0 };
    old.count += 1;
    old.energy += Math.min(6, magnitude2d);
    old.last = performance.now();
    state.radar.heat.set(key, old);
    if (state.radar.heat.size > 120) {
      const oldest = [...state.radar.heat.entries()].sort((a,b) => a[1].last - b[1].last)[0]?.[0];
      if (oldest) state.radar.heat.delete(oldest);
    }
  }
  drawImpactRadar(long, lat, vert);
}

function drawImpactRadar(long, lat, vert) {
  const canvas = $('radarCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const radius = Math.min(w, h) * 0.38;
  const maxG = 4.5;
  const now = performance.now();

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(2,6,23,0.96)';
  ctx.fillRect(0, 0, w, h);

  // 累積熱區：同一方向反覆出現會變成較大的模糊光暈。
  for (const cell of state.radar.heat.values()) {
    const age = Math.max(0, now - cell.last);
    const decay = clamp(1 - age / 180000, 0.18, 1); // 三分鐘內保留較強熱度
    const x = cx + cell.x * radius;
    const y = cy + cell.y * radius;
    const heatSize = clamp(10 + Math.sqrt(cell.energy) * 9, 12, 58);
    const alpha = clamp(0.05 + Math.sqrt(cell.count) * 0.035, 0.05, 0.28) * decay;
    const g = ctx.createRadialGradient(x, y, 0, x, y, heatSize);
    g.addColorStop(0, `rgba(56,189,248,${alpha})`);
    g.addColorStop(0.45, `rgba(251,191,36,${alpha * 0.55})`);
    g.addColorStop(1, 'rgba(56,189,248,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, heatSize, 0, Math.PI * 2);
    ctx.fill();
  }

  // 同心圓與十字線。
  ctx.strokeStyle = 'rgba(148,163,184,.25)';
  ctx.lineWidth = 2;
  for (let i = 1; i <= 4; i++) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius * i / 4, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(148,163,184,.28)';
  ctx.beginPath(); ctx.moveTo(cx - radius, cy); ctx.lineTo(cx + radius, cy); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx, cy - radius); ctx.lineTo(cx, cy + radius); ctx.stroke();

  // 舒適區。
  ctx.fillStyle = 'rgba(34,197,94,.08)';
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.28, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(34,197,94,.22)';
  ctx.stroke();

  // 軸向標籤。
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '700 18px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('煞車', cx, cy - radius - 22);
  ctx.fillText('加速', cx, cy + radius + 36);
  ctx.textAlign = 'right';
  ctx.fillText('左側向', cx - radius - 18, cy + 6);
  ctx.textAlign = 'left';
  ctx.fillText('右側向', cx + radius + 18, cy + 6);
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(226,232,240,.55)';
  ctx.font = '13px sans-serif';
  ctx.fillText('Comfort Zone', cx, cy + 4);

  // 近期殘影：越舊越淡。
  const trailMs = 45000;
  state.radar.points = state.radar.points.filter(p => now - p.born < trailMs || state.recording);
  for (const p of state.radar.points) {
    const age = now - p.born;
    const alpha = clamp(1 - age / trailMs, 0.05, 0.62);
    const nx = clamp(p.lat / maxG, -1, 1);
    const ny = clamp(-p.long / maxG, -1, 1);
    const x = cx + nx * radius;
    const y = cy + ny * radius;
    const dotR = clamp(3 + p.magnitude * 2.2, 3, 13);
    ctx.fillStyle = `rgba(186,230,253,${alpha})`;
    ctx.beginPath();
    ctx.arc(x, y, dotR, 0, Math.PI * 2);
    ctx.fill();
  }

  // 最新亮點。
  const nx = clamp(lat / maxG, -1, 1);
  const ny = clamp(-long / maxG, -1, 1);
  const x = cx + nx * radius;
  const y = cy + ny * radius;
  const mag = Math.sqrt(long * long + lat * lat);
  const pulse = 14 + Math.sin(now / 90) * 3;
  ctx.fillStyle = 'rgba(255,255,255,.92)';
  ctx.beginPath(); ctx.arc(x, y, clamp(4 + mag * 2.5, 4, 16), 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(56,189,248,.75)';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(x, y, pulse, 0, Math.PI * 2); ctx.stroke();

  // 強度圈標籤。
  ctx.fillStyle = 'rgba(203,213,225,.78)';
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'left';
  ['輕微', '中等', '強烈', '嚴重'].forEach((label, i) => {
    ctx.fillText(label, cx + 8, cy - radius * (i + 1) / 4 + 4);
  });

  updateZImpactBar(vert);
}

function updateZImpactBar(vert) {
  const v = Math.abs(vert || 0);
  const pct = clamp(v / 6 * 100, 0, 100);
  const bar = $('zBar');
  if (bar) {
    bar.style.height = `${pct}%`;
    bar.style.width = `${pct}%`;
  }
  const label = $('zImpactValue');
  if (label) label.textContent = fmt(v);
}

$('permissionBtn').addEventListener('click', requestSensors);
$('calibrateBtn').addEventListener('click', calibrate);
$('startBtn').addEventListener('click', startTrip);
$('stopBtn').addEventListener('click', stopTrip);
$('downloadBtn').addEventListener('click', downloadReport);
$('clearBtn').addEventListener('click', clearScreen);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(console.warn));
}

drawWave(0,0,0);
drawImpactRadar(0,0,0);
