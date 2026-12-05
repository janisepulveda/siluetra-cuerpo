// siluetra v5 · cuerpo
//
// el trazo se vuelve texto. aquí el trazo lo hace la mano.
//
// gesto: juntar pulgar e índice (como quien toma un lápiz) baja el lápiz
// y escribe; abrir los dedos lo levanta: el trazo queda un momento y se
// dispersa; las letras sueltas quedan un rato en el fondo y se van borrando.
// nada se escribe solo.
// con la mano abierta se ve un anillo que se cierra a medida que los
// dedos se acercan, para saber cuándo vas a escribir.
// funcionan dos manos a la vez, cada una con su trazo.
// sin cámara: mouse o pantalla táctil.
//
// abrir con un servidor local (no con file://):
//   python3 servir.py      (sin caché: siempre carga la última versión)
// parámetros de la dirección:
//   ?debug            vista de la cámara con la mano y la medida del pellizco
//   ?texto=hola mundo cambia el texto
//   ?liviano          modelo de mano liviano (para la Raspberry Pi)
// teclas: d debug · c limpiar todo · s guardar png · f pantalla completa
//         k calibrar el espacio de la mano · r volver al espacio por defecto
//
// calibrar (k): durante unos segundos mueve la mano pellizcando hasta donde
// alcances, arriba, abajo y a los lados. esa zona pasa a ser toda la pantalla
// y queda guardada en este navegador.

const Q = new URLSearchParams(location.search);

const CONFIG = {
  // el texto del dibujador de siluetra
  texto: Q.get("texto") ? Q.get("texto").trim() + " · " :
    "para mi tristeza, violeta azul · clavelina roja pa mi pasión · y para saber si me corresponde · " +
    "deshojo un blanco manzanillón · si me quiere mucho, poquito o nada · tranquilo queda mi corazón · ",
  fondo: "#1c3d2a",
  crema: "#e8dcc0",
  colores: ["#e8dcc0", "#b090cc", "#c97040", "#7ab89a", "#d4a0b0"],
  fuente: "'IM Fell DW Pica', Georgia, serif",
  letra: 0.028,            // tamaño de letra, proporción del lado menor de la pantalla
  espacio: 0.04,           // aire extra entre letras, proporción del tamaño (0 = como texto normal)

  // mano
  manos: 2,
  complejidad: Q.has("liviano") ? 0 : 1,  // 1 preciso (reconoce mejor la mano de cerca), 0 liviano
  deteccion: 0.5,          // confianza para encontrar una mano nueva
  seguimiento: 0.3,        // confianza para no soltar una mano ya encontrada (bajo = la sigue aunque esté grande o cortada)
  margen: { lados: 0.17, arriba: 0.14, abajo: 0.26 },  // borde de cámara que no se usa si no hay calibración (abajo más: ahí queda la palma)
  durCalibrar: 6000,       // ms que dura la calibración
  cerca: 0.30,             // tamaño de la palma (proporción del alto del video) desde el que se avisa que está muy cerca
  pellizcoEntra: 0.30,     // distancia pulgar-índice / tamaño de la palma para bajar el lápiz
  pellizcoSale: 0.55,      // para levantarlo (bastante más alto que entra: no se suelta solo)
  suavePellizco: 0.45,     // 0 a 1: cuánto pesa cada medida nueva del pellizco (menos = más estable)
  cuadrosEntra: 2,         // cuadros seguidos que confirman el pellizco
  msSale: 140,             // ms con los dedos abiertos para soltar
  toleranciaPerdida: 700,  // ms sin ver la mano antes de cortar el trazo
  salto: 0.10,             // si la mano reaparece más lejos que esto (proporción de pantalla), empieza otro trazo
  filtro: { minCorte: 0.8, beta: 0.006, dCorte: 1.0 },  // filtro One Euro, en píxeles
  pasoControl: 0.35,       // distancia mínima entre puntos del trazo, proporción del tamaño de letra
  largoMinimo: 40,         // px; trazos más cortos se descartan

  // al soltar el trazo
  durPausa: 6000,          // ms que el trazo queda entero antes de dispersarse
  durFuga: 6000,           // ms que tarda en dispersarse
  durResto: 15000,         // ms que las letras sueltas quedan en el fondo
  durBorrar: 10000         // ms que tardan en borrarse del todo
};
const DUR_TOTAL = CONFIG.durPausa + CONFIG.durFuga;

// ---------- lienzo ----------

const cv = document.getElementById("c");
const ctx = cv.getContext("2d");
const capa = document.createElement("canvas");   // sedimento: trazos que ya pasaron
const cctx = capa.getContext("2d");
const video = document.getElementById("v");
const overlay = document.getElementById("overlay");
const dbg = document.getElementById("debug-c");
const dbctx = dbg.getContext("2d");
let debug = Q.has("debug");
let W = 0, H = 0, D = 1;

function ajustar(){
  D = Math.min(window.devicePixelRatio || 1, 1.5); // límite para la Pi
  W = window.innerWidth;
  H = window.innerHeight;
  for (const c of [cv, capa]){
    c.width = Math.round(W * D);
    c.height = Math.round(H * D);
  }
}
window.addEventListener("resize", ajustar);
ajustar();

const tamLetra = () => Math.max(12, Math.min(W, H) * CONFIG.letra);
const tamUI = () => Math.max(12, Math.min(W, H) * 0.042);  // textos de ayuda: no cambian con el tamaño de letra

// ---------- utilidades ----------

function rng(semilla){
  return function(){
    semilla |= 0;
    semilla = semilla + 0x6D2B79F5 | 0;
    let t = Math.imul(semilla ^ semilla >>> 15, 1 | semilla);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const azar = rng(7);
const ruido = (k, s) => { const x = Math.sin(k * 127.1 + s * 311.7) * 43758.5453; return x - Math.floor(x); };
const clamp01 = v => Math.min(1, Math.max(0, v));
const suave = p => p * p * (3 - 2 * p);

function cr(p0, p1, p2, p3, t){
  const t2 = t*t, t3 = t2*t;
  return 0.5 * ((2*p1) + (-p0+p2)*t + (2*p0-5*p1+4*p2-p3)*t2 + (-p0+3*p1-3*p2+p3)*t3);
}

// curva suave (Catmull-Rom) por los puntos de control, con un temblor leve de mano
function suavizar(ctrl, m, fase){
  if (ctrl.length < 2) return ctrl.slice();
  const P = [ctrl[0], ...ctrl, ctrl[ctrl.length-1]];
  const out = [];
  for (let i = 1; i < P.length-2; i++){
    for (let j = 0; j < m; j++){
      const t = j / m;
      out.push([
        cr(P[i-1][0], P[i][0], P[i+1][0], P[i+2][0], t),
        cr(P[i-1][1], P[i][1], P[i+1][1], P[i+2][1], t)
      ]);
    }
  }
  out.push(ctrl[ctrl.length-1]);
  return out.map((p, k) => [
    p[0] + 0.0016 * Math.sin(k*0.37 + fase),
    p[1] + 0.0016 * Math.cos(k*0.29 + fase*1.3)
  ]);
}

let colorIdx = 0;
const siguienteColor = () => CONFIG.colores[colorIdx++ % CONFIG.colores.length];

function crearTrazo(ctrl, m, color){
  const fase = azar() * 6.28;
  return { fase, semilla: azar() * 1000, color, dense: suavizar(ctrl, m, fase) };
}

// ---------- texto sobre el trazo (hilo doble, como el dibujador) ----------

// ancho real de cada letra, para que el texto se lea como texto y no como letras sueltas
const medidor = document.createElement("canvas").getContext("2d");
let anchos = new Map(), anchosFs = 0;
function anchoDe(ch, fs){
  if (fs !== anchosFs){ anchos = new Map(); anchosFs = fs; medidor.font = `italic ${fs}px ${CONFIG.fuente}`; }
  let w = anchos.get(ch);
  if (w === undefined){ w = medidor.measureText(ch).width; anchos.set(ch, w); }
  return w;
}
document.fonts.ready.then(() => { anchosFs = 0; });

function letrasEn(s, escribe){
  const P = s.dense.map(p => [p[0] * W, p[1] * H]);
  const fs = tamLetra();
  const aire = fs * CONFIG.espacio;
  const out = [];
  if (P.length < 2) return { out, fs };
  const L = [0];
  for (let i = 1; i < P.length; i++) L.push(L[i-1] + Math.hypot(P[i][0] - P[i-1][0], P[i][1] - P[i-1][1]));
  const total = L[L.length - 1];
  const hasta = total * escribe;
  // punto a una distancia d del inicio (búsqueda binaria)
  const en = d => {
    d = Math.min(total, Math.max(0, d));
    let lo = 0, hi = L.length - 1;
    while (hi - lo > 1){ const m = (lo + hi) >> 1; if (L[m] <= d) lo = m; else hi = m; }
    const t = (L[hi] - L[lo]) ? (d - L[lo]) / (L[hi] - L[lo]) : 0;
    return [P[lo][0] + (P[hi][0] - P[lo][0]) * t, P[lo][1] + (P[hi][1] - P[lo][1]) * t];
  };
  // el giro de cada letra se mide sobre un tramo de ~una letra de ancho:
  // así un temblor pequeño de la línea no la hace bailar
  const medio = fs * 0.5;
  let d = 0, k = 0;
  while (true){
    const ch = CONFIG.texto[k % CONFIG.texto.length];
    const w = anchoDe(ch, fs);
    if (d + w > hasta) break;
    const c = d + w / 2;
    const [x, y] = en(c);
    const a = en(c - medio), b = en(c + medio);
    out.push({ x, y, ang: Math.atan2(b[1] - a[1], b[0] - a[0]), ch, k });
    k++;
    d += w + aire;
  }
  return { out, fs };
}

function dibujarTrazo(c, s, escribe, fuga, alfa = 1){
  const { out, fs } = letrasEn(s, escribe);
  if (!out.length) return;
  c.font = `italic ${fs}px ${CONFIG.fuente}`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillStyle = s.color;
  const desp = Math.min(1.4, fs / 7); // hilo doble del dibujador (1, 0.6 a 7px), sutil en letra grande

  for (let capaHilo = 0; capaHilo < 2; capaHilo++){
    const base = capaHilo === 0 ? 0.45 : 0.9;
    const ox = capaHilo === 0 ? desp : 0, oy = capaHilo === 0 ? desp * 0.6 : 0;
    for (const L of out){
      const r1 = ruido(L.k, s.semilla), r2 = ruido(L.k + 0.5, s.semilla + 7);
      const a = alfa * base * (1 - fuga * (0.45 + 0.55 * r2));
      if (a <= 0.01) continue;
      let x = L.x + ox, y = L.y + oy, ang = L.ang;
      if (fuga > 0){
        const amp = fuga * fs * 3.5 * (0.5 + r1);
        x += amp * Math.sin(L.y * 0.012 + s.fase + L.k * 0.4);
        y += amp * Math.cos(L.x * 0.010 + s.fase);
        ang += fuga * (r1 - 0.5) * 1.4;
      }
      const co = Math.cos(ang) * D, si = Math.sin(ang) * D;
      c.globalAlpha = a;
      c.setTransform(co, si, -si, co, x * D, y * D);
      c.fillText(L.ch, 0, 0);
    }
  }
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
}

// ---------- trazos soltados: quietos, luego se dispersan y quedan de rastro ----------

let activos = [];   // { s, t0 }

// letras sueltas que ya se dispersaron: quedan en el fondo y se van borrando.
// se dibujan en una capa aparte que se rehace pocas veces por segundo
// (el borrado es lento, no se nota, y así la Pi no se cansa).
let restos = [];        // { s, t }
let capaSucia = true, ultimaCapa = 0;

function sedimentar(s){
  restos.push({ s, t: performance.now() });
  capaSucia = true;
}

function limpiarCapa(){
  restos = [];
  capaSucia = true;
}

function rehacerCapa(now){
  const vida = CONFIG.durResto + CONFIG.durBorrar;
  restos = restos.filter(r => now - r.t < vida);
  cctx.setTransform(1, 0, 0, 1, 0, 0);
  cctx.clearRect(0, 0, capa.width, capa.height);
  for (const r of restos){
    const a = 1 - clamp01((now - r.t - CONFIG.durResto) / CONFIG.durBorrar);
    dibujarTrazo(cctx, r.s, 1, 1, a);
  }
  capaSucia = false;
  ultimaCapa = now;
}
window.addEventListener("resize", () => { capaSucia = true; });

// ---------- trazos en vivo (uno por mano, o por el mouse) ----------

const vivos = new Map(); // fuente -> { ctrl, punta, obj }
// ctrl solo crece: lo ya escrito no se recalcula distinto en el cuadro siguiente,
// y las letras no se deslizan. punta es la posición actual del lápiz.

function empezar(fuente, x, y){
  const obj = crearTrazo([[x, y], [x, y]], 1, siguienteColor());
  vivos.set(fuente, { ctrl: [[x, y]], punta: [x, y], obj });
}

function agregar(fuente, x, y){
  const v = vivos.get(fuente);
  if (!v) return empezar(fuente, x, y);
  v.punta = [x, y];
  const u = v.ctrl[v.ctrl.length - 1];
  if (Math.hypot((x - u[0]) * W, (y - u[1]) * H) >= tamLetra() * CONFIG.pasoControl) v.ctrl.push([x, y]);
}

function puntosDe(v){
  const u = v.ctrl[v.ctrl.length - 1];
  const cerca = Math.hypot((v.punta[0] - u[0]) * W, (v.punta[1] - u[1]) * H) < 1;
  return cerca ? v.ctrl : v.ctrl.concat([v.punta]);
}

function largoPx(pts){
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot((pts[i][0] - pts[i-1][0]) * W, (pts[i][1] - pts[i-1][1]) * H);
  return L;
}

function terminar(fuente){
  const v = vivos.get(fuente);
  vivos.delete(fuente);
  if (!v) return;
  const pts = puntosDe(v);
  if (pts.length < 3 || largoPx(pts) < CONFIG.largoMinimo) return;
  const s = v.obj;
  s.dense = suavizar(pts, 6, s.fase);  // la misma curva que se veía mientras se escribía
  activos.push({ s, t0: performance.now() });
}

// mouse y pantalla táctil
cv.addEventListener("pointerdown", e => {
  cv.setPointerCapture(e.pointerId);
  empezar("p" + e.pointerId, e.clientX / W, e.clientY / H);
});
cv.addEventListener("pointermove", e => {
  if (vivos.has("p" + e.pointerId)) agregar("p" + e.pointerId, e.clientX / W, e.clientY / H);
});
cv.addEventListener("pointerup", e => terminar("p" + e.pointerId));
cv.addEventListener("pointercancel", e => terminar("p" + e.pointerId));

// ---------- filtro One Euro: quita el temblor sin agregar retraso al moverse rápido ----------

class FiltroBajo {
  constructor(){ this.y = null; }
  paso(x, a){ this.y = this.y === null ? x : a * x + (1 - a) * this.y; return this.y; }
}
class UnEuro {
  constructor({ minCorte, beta, dCorte }){
    this.minCorte = minCorte; this.beta = beta; this.dCorte = dCorte;
    this.x = new FiltroBajo(); this.dx = new FiltroBajo(); this.t = null; this.prev = null;
  }
  static alfa(corte, dt){ const tau = 1 / (2 * Math.PI * corte); return 1 / (1 + tau / dt); }
  paso(v, t){
    if (this.t === null){ this.t = t; this.prev = v; this.dx.paso(0, 1); return this.x.paso(v, 1); }
    const dt = Math.max(1e-3, (t - this.t) / 1000);
    this.t = t;
    const dv = this.dx.paso((v - this.prev) / dt, UnEuro.alfa(this.dCorte, dt));
    this.prev = v;
    const corte = this.minCorte + this.beta * Math.abs(dv);
    return this.x.paso(v, UnEuro.alfa(corte, dt));
  }
}

// ---------- manos ----------

const estados = new Map(); // id -> estado de una mano
let idMano = 0;
let ultimaMano = 0;
let tamUltimo = 0;      // tamaño de la última mano vista
let cercaHasta = 0;     // hasta cuándo mostrar el aviso de "muy cerca"

function nuevoEstado(){
  return {
    id: "m" + (idMano++),
    fx: new UnEuro(CONFIG.filtro), fy: new UnEuro(CONFIG.filtro),
    bruto: null, punto: null, razon: null,
    lapiz: false, cuentaOn: 0, abiertoDesde: 0, visto: 0
  };
}

// zona de la cámara (en coordenadas 0-1 del video, ya en espejo) que corresponde a toda la pantalla
let zona = null;
try { zona = JSON.parse(localStorage.getItem("siluetra-zona")); } catch (e) {}

function zonaPorDefecto(){
  // la parte del video que cubre la pantalla, menos los márgenes
  const vw = video.videoWidth, vh = video.videoHeight;
  const sc = Math.max(W / vw, H / vh);
  const fw = W / (vw * sc), fh = H / (vh * sc);
  const x0 = 0.5 - fw / 2, y0 = 0.5 - fh / 2;
  const m = CONFIG.margen;
  return {
    x: x0 + fw * m.lados, w: fw * (1 - 2 * m.lados),
    y: y0 + fh * m.arriba, h: fh * (1 - m.arriba - m.abajo)
  };
}

function mapearVideo(nx, ny){
  // la pantalla completa corresponde a una zona interior de lo que ve la cámara:
  // así se llega al borde de la pantalla con la mano todavía entera en el cuadro
  const z = zona || zonaPorDefecto();
  const u = 1 - nx; // espejo
  return [ (u - z.x) / z.w, (ny - z.y) / z.h ];
}

// ---------- calibración ----------

let calibrando = 0;      // momento en que empezó, o 0
let muestras = [];

function empezarCalibracion(){
  if (!manos) return;
  for (const id of [...vivos.keys()]) terminar(id);
  for (const e of estados.values()) e.lapiz = false;
  muestras = [];
  calibrando = performance.now();
}

function terminarCalibracion(){
  calibrando = 0;
  if (muestras.length < 30) return;   // muy pocas: se deja como estaba
  const pct = (arr, p) => { const a = arr.slice().sort((x, y) => x - y); return a[Math.floor(p * (a.length - 1))]; };
  const us = muestras.map(m => m[0]), vs = muestras.map(m => m[1]);
  // se descartan los extremos (2 %) para que un salto del modelo no agrande la zona
  const x0 = pct(us, 0.02), x1 = pct(us, 0.98), y0 = pct(vs, 0.02), y1 = pct(vs, 0.98);
  if (x1 - x0 < 0.15 || y1 - y0 < 0.15) return;  // zona demasiado chica: probablemente no se movió
  // un poco hacia adentro: el borde de la pantalla queda donde la lectura todavía es firme
  const ix = (x1 - x0) * 0.04, iy = (y1 - y0) * 0.04;
  zona = { x: x0 + ix, w: (x1 - x0) - 2 * ix, y: y0 + iy, h: (y1 - y0) - 2 * iy };
  try { localStorage.setItem("siluetra-zona", JSON.stringify(zona)); } catch (e) {}
}

function dibujarCalibracion(now){
  const fs = tamUI();
  const t = clamp01((now - calibrando) / CONFIG.durCalibrar);
  ctx.setTransform(D, 0, 0, D, 0, 0);
  // los puntos donde la cámara sí leyó la mano, en la posición que tendrán en pantalla
  const zp = zona;
  ctx.fillStyle = CONFIG.crema;
  ctx.globalAlpha = 0.5;
  for (const [u, v] of muestras){
    const z = zp || zonaPorDefecto();
    ctx.fillRect(((u - z.x) / z.w) * W - 1.5, ((v - z.y) / z.h) * H - 1.5, 3, 3);
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.globalAlpha = 0.85;
  ctx.font = `italic ${fs * 0.7}px ${CONFIG.fuente}`;
  ctx.fillText("calibrando · mueve la mano pellizcando hasta donde alcances", W / 2, H / 2 - fs * 0.6);
  ctx.globalAlpha = 0.5;
  ctx.font = `italic ${fs * 0.5}px ${CONFIG.fuente}`;
  ctx.fillText("arriba, abajo y a los lados", W / 2, H / 2 + fs * 0.4);
  // barra de tiempo
  ctx.globalAlpha = 0.5;
  ctx.fillRect(W / 2 - fs * 4, H / 2 + fs * 1.2, fs * 8 * t, 1.5);
  ctx.globalAlpha = 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function medirMano(lm){
  const ar = (video.videoWidth / video.videoHeight) || 16 / 9;
  const d = (a, b) => Math.hypot((a.x - b.x) * ar, a.y - b.y, (a.z - b.z) * ar);
  // tamaño de la palma: promedio de dos medidas, para que no dependa del giro de la mano
  const palma = (d(lm[0], lm[9]) + d(lm[5], lm[17]) * 1.3) / 2 || 0.1;
  const razon = d(lm[4], lm[8]) / palma;
  // el lápiz está entre el pulgar y el índice: no salta al cerrar los dedos
  const [x, y] = mapearVideo((lm[4].x + lm[8].x) / 2, (lm[4].y + lm[8].y) / 2);
  // fuera del cuadro: algún punto de la mano queda en el borde del video
  const cortada = lm.some(p => p.x < 0.01 || p.x > 0.99 || p.y < 0.01 || p.y > 0.99);
  const u = 1 - (lm[4].x + lm[8].x) / 2, v = (lm[4].y + lm[8].y) / 2;  // en el video, con espejo
  return { x, y, u, v, razon, tam: palma, cortada };
}

function alResultado(res){
  const now = performance.now();
  const lms = res.multiHandLandmarks || [];
  const medidas = lms.map(medirMano);

  if (calibrando){
    for (const m of medidas) if (!m.cortada) muestras.push([m.u, m.v]);
    if (lms.length) ultimaMano = now;
    if (debug) dibujarDebug(lms, []);
    return;
  }

  // empareja cada mano detectada con la mano más cercana del cuadro anterior
  const libres = new Set(estados.keys());
  const asignadas = [];
  for (const m of medidas){
    // con una sola mano en juego, se acepta un salto mayor (movimientos rápidos)
    let mejor = null, mejorD = (medidas.length === 1 && estados.size === 1) ? 0.6 : 0.35;
    for (const id of libres){
      const e = estados.get(id);
      const dd = Math.hypot(m.x - e.bruto[0], m.y - e.bruto[1]);
      if (dd < mejorD){ mejor = id; mejorD = dd; }
    }
    let e;
    if (mejor !== null){ e = estados.get(mejor); libres.delete(mejor); }
    else { e = nuevoEstado(); estados.set(e.id, e); }
    asignadas.push([e, m]);
  }

  for (const [e, m] of asignadas) procesarMano(e, m, now);

  // manos que no aparecieron: si pasa la tolerancia, se corta su trazo
  for (const id of libres){
    const e = estados.get(id);
    if (now - e.visto > CONFIG.toleranciaPerdida){
      terminar(e.id);
      estados.delete(id);
    }
  }

  if (medidas.length){
    ultimaMano = now;
    tamUltimo = Math.max(...medidas.map(m => m.tam));
    if (medidas.some(m => m.tam > CONFIG.cerca || (m.cortada && m.tam > CONFIG.cerca * 0.7))) cercaHasta = now + 2500;
  } else if (now - ultimaMano < 400 && tamUltimo > CONFIG.cerca * 0.8){
    // se perdió estando grande: casi seguro fue por estar muy cerca
    cercaHasta = now + 3000;
  }
  if (debug) dibujarDebug(lms, asignadas);
}

function procesarMano(e, m, now){
  const ausente = e.visto ? now - e.visto : 0;
  const antes = e.punto;
  e.visto = now;
  e.bruto = [m.x, m.y];
  // la medida del pellizco se promedia: un cuadro ruidoso no suelta el lápiz
  e.razon = e.razon === null ? m.razon : e.razon + (m.razon - e.razon) * CONFIG.suavePellizco;

  // si la mano se perdió un momento, el filtro parte de nuevo (no arrastra una línea)
  if (ausente > 200){ e.fx = new UnEuro(CONFIG.filtro); e.fy = new UnEuro(CONFIG.filtro); }
  const px = e.fx.paso(m.x * W, now) / W;
  const py = e.fy.paso(m.y * H, now) / H;
  e.punto = [px, py];

  if (!e.lapiz){
    e.cuentaOn = e.razon < CONFIG.pellizcoEntra ? e.cuentaOn + 1 : 0;
    if (e.cuentaOn >= CONFIG.cuadrosEntra){
      e.lapiz = true; e.abiertoDesde = 0;
      empezar(e.id, px, py);
    }
    return;
  }

  // volvió de una pérdida lejos de donde estaba: otro trazo, sin línea recta entre ambos
  if (ausente > 120 && antes && Math.hypot(px - antes[0], py - antes[1]) > CONFIG.salto){
    terminar(e.id);
    empezar(e.id, px, py);
    return;
  }

  // con la mano cortada por el borde del video, el modelo calcula mal los dedos:
  // no se suelta el lápiz por eso
  if (e.razon > CONFIG.pellizcoSale && !m.cortada){
    // mientras los dedos se abren no se agregan puntos: evita el gancho final
    if (!e.abiertoDesde) e.abiertoDesde = now;
    if (now - e.abiertoDesde >= CONFIG.msSale){
      e.lapiz = false; e.cuentaOn = 0; e.abiertoDesde = 0;
      terminar(e.id);
    }
  } else {
    // pellizco cerrado, o mano cortada: el trazo sigue
    e.abiertoDesde = 0;
    agregar(e.id, px, py);
  }
}

function dibujarDebug(lms, asignadas){
  const w = dbg.width, h = dbg.height;
  dbctx.save();
  dbctx.translate(w, 0);
  dbctx.scale(-1, 1);
  dbctx.drawImage(video, 0, 0, w, h);
  dbctx.restore();
  dbctx.fillStyle = "rgba(28,61,42,0.35)";
  dbctx.fillRect(0, 0, w, h);
  for (const lm of lms){
    dbctx.fillStyle = CONFIG.crema;
    for (const p of lm){
      dbctx.beginPath();
      dbctx.arc((1 - p.x) * w, p.y * h, 2, 0, 6.28);
      dbctx.fill();
    }
  }
  dbctx.font = "italic 13px Georgia, serif";
  dbctx.fillStyle = CONFIG.crema;
  asignadas.forEach(([e], i) => {
    dbctx.fillText(`${e.id}  pellizco ${e.razon.toFixed(2)}  palma ${tamUltimo.toFixed(2)}  ${e.lapiz ? "escribe" : "—"}`, 8, 18 + i * 16);
  });
  dbctx.fillText(`entra < ${CONFIG.pellizcoEntra}  sale > ${CONFIG.pellizcoSale}`, 8, h - 8);
}

let procesando = false;
let manos = null;

async function iniciarCamara(){
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    });
    video.srcObject = stream;
    await video.play();
    overlay.style.display = "none";
    if (debug) dbg.style.display = "block";

    manos = new Hands({ locateFile: f => "hands/" + f });
    manos.setOptions({
      maxNumHands: CONFIG.manos,
      modelComplexity: CONFIG.complejidad,
      minDetectionConfidence: CONFIG.deteccion,
      minTrackingConfidence: CONFIG.seguimiento
    });
    manos.onResults(alResultado);
  } catch (e) {
    overlay.textContent = "sin cámara: dibuja con el mouse o la pantalla táctil";
    overlay.style.display = "flex";
    setTimeout(() => { overlay.style.display = "none"; }, 2500);
  }
}

async function bucleManos(){
  if (manos && video.readyState >= 2 && !procesando){
    procesando = true;
    try { await manos.send({ image: video }); } catch (e) {}
    procesando = false;
  }
  requestAnimationFrame(bucleManos);
}

// ---------- cursores y textos de ayuda ----------

function dibujarCursores(now){
  const fs = tamLetra();
  for (const e of estados.values()){
    if (!e.punto || now - e.visto > 200) continue;
    const x = e.punto[0] * W, y = e.punto[1] * H;
    ctx.setTransform(D, 0, 0, D, 0, 0);
    if (e.lapiz){
      const v = vivos.get(e.id);
      ctx.fillStyle = v ? v.obj.color : CONFIG.crema;
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.arc(x, y, fs * 0.2, 0, 6.28);
      ctx.fill();
    } else {
      // el anillo se cierra a medida que los dedos se acercan
      const p = clamp01((e.razon - CONFIG.pellizcoEntra) / (1.1 - CONFIG.pellizcoEntra));
      ctx.strokeStyle = CONFIG.crema;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.35 + 0.35 * (1 - p);
      ctx.beginPath();
      ctx.arc(x, y, fs * (0.3 + 1.1 * p), 0, 6.28);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

let ayudaAlfa = 0, cercaAlfa = 0;
function dibujarAyuda(now){
  const muyCerca = now < cercaHasta;
  const quiere = (manos && !muyCerca && now - ultimaMano > 4000 && vivos.size === 0) ? 1 : 0;
  ayudaAlfa += (quiere - ayudaAlfa) * 0.04;
  cercaAlfa += ((muyCerca ? 1 : 0) - cercaAlfa) * 0.08;
  const fs = tamUI();
  ctx.setTransform(D, 0, 0, D, 0, 0);
  ctx.fillStyle = CONFIG.crema;
  ctx.textBaseline = "alphabetic";

  ctx.font = `italic ${fs * 0.46}px ${CONFIG.fuente}`;
  ctx.textAlign = "left";
  ctx.globalAlpha = 0.3;
  ctx.fillText("siluetra", fs * 0.6, fs * 0.95);

  if (ayudaAlfa > 0.01){
    ctx.font = `italic ${fs * 0.43}px ${CONFIG.fuente}`;
    ctx.textAlign = "center";
    ctx.globalAlpha = 0.45 * ayudaAlfa;
    ctx.fillText("junta el pulgar y el índice para escribir · ábrelos para soltar", W / 2, H - fs * 0.8);
  }
  if (cercaAlfa > 0.01){
    ctx.font = `italic ${fs * 0.6}px ${CONFIG.fuente}`;
    ctx.textAlign = "center";
    ctx.globalAlpha = 0.7 * cercaAlfa;
    ctx.fillText("aleja un poco la mano de la cámara", W / 2, H - fs * 0.8);
  }
  ctx.globalAlpha = 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

// ---------- cuadro ----------

function cuadro(now){
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = CONFIG.fondo;
  ctx.fillRect(0, 0, cv.width, cv.height);
  const borrando = restos.some(r => now - r.t > CONFIG.durResto);
  if (capaSucia || (borrando && now - ultimaCapa > 250)) rehacerCapa(now);
  ctx.drawImage(capa, 0, 0);

  activos = activos.filter(a => {
    const e = now - a.t0;
    if (e >= DUR_TOTAL){ sedimentar(a.s); return false; }
    const fug = clamp01((e - CONFIG.durPausa) / CONFIG.durFuga);
    dibujarTrazo(ctx, a.s, 1, fug);
    return true;
  });

  for (const v of vivos.values()){
    const pts = puntosDe(v);
    if (pts.length < 2) continue;
    v.obj.dense = suavizar(pts, 6, v.obj.fase);
    dibujarTrazo(ctx, v.obj, 1, 0);
  }

  if (calibrando){
    if (now - calibrando >= CONFIG.durCalibrar) terminarCalibracion();
    else dibujarCalibracion(now);
  } else {
    dibujarCursores(now);
    dibujarAyuda(now);
  }
  requestAnimationFrame(cuadro);
}

// ---------- teclas ----------

window.addEventListener("keydown", e => {
  if (e.key === "d"){
    debug = !debug;
    dbg.style.display = debug && manos ? "block" : "none";
  } else if (e.key === "c"){
    activos = [];
    limpiarCapa();
  } else if (e.key === "s"){
    cv.toBlob(b => {
      const a = document.createElement("a");
      a.download = "siluetra.png";
      a.href = URL.createObjectURL(b);
      a.click();
    });
  } else if (e.key === "k"){
    empezarCalibracion();
  } else if (e.key === "r"){
    zona = null;
    try { localStorage.removeItem("siluetra-zona"); } catch (err) {}
  } else if (e.key === "f"){
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  }
});

// ---------- inicio ----------

document.fonts.load(`italic 20px ${CONFIG.fuente}`).catch(() => {});
requestAnimationFrame(cuadro);
iniciarCamara().then(() => { if (manos) requestAnimationFrame(bucleManos); });
