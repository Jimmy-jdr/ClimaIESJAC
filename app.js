'use strict'
const VERSION = '0.6.0'
const ZONA = 'Europe/Madrid'

/* ===== Ajustes ===== */
const MIN_AL_DIA = 25        // hasta aquí, la lectura está al día (las placas envían cada 15 min)
const MIN_SIN_SENAL = 40     // a partir de aquí, "sin señal"; entre medias, "retraso"
const REFRESCO_MS = 5 * 60 * 1000
const CONFORT = { temp: [21, 25], hr: [40, 60] }
const PERIODOS = { 6: '6 h', 24: '24 h', 48: '48 h', 168: '1 sem', 720: '1 mes' }
const COLORES = ['#155bea', '#e56313', '#009674', '#ad50d0', '#bb3265', '#947217']
const MAX_COMPARAR = 6
// Avisos: valores fuera de estos márgenes en la última lectura
const AVISO = { frio: 18, calor: 27, seco: 30, humedo: 70 }
const SIN_ZONA = 'Otras aulas'
// Tendencia: pendiente de la temperatura en las últimas 2 h (°C por hora), calculada en el servidor
function datosTendencia(a) {
  if (!Number.isFinite(a.pend) || a.s && a.s.n >= 2) return null
  const p = a.pend
  if (Math.abs(p) < TENDENCIA_MIN) return { flecha: '→', color: 'var(--muted)', texto: 'Estable' }
  return p > 0
    ? { flecha: '↑', color: '#e0541a', texto: 'Subiendo ' + num(p) + ' °C/h' }
    : { flecha: '↓', color: '#2c6fd6', texto: 'Bajando ' + num(-p) + ' °C/h' }
}
function tendencia(a) {
  const t = datosTendencia(a)
  return t ? '<span class="tendencia" style="color:' + t.color + '" title="' + t.texto + '" aria-label="' + t.texto + '">' + t.flecha + '</span>' : ''
}
// Horario del centro (turno diurno y vespertino), de lunes a viernes
const HORARIO = { desde: 8 * 60 + 30, hasta: 22 * 60 }
const LABORABLES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']
const TENDENCIA_MIN = 0.15  // °C por hora: por debajo se considera estable

/* ===== Tema claro / oscuro ===== */
const esOscuro = () => {
  const t = document.documentElement.dataset.tema
  return t ? t === 'oscuro' : matchMedia('(prefers-color-scheme: dark)').matches
}
function ponerTema(t) {
  if (t === 'auto') { delete document.documentElement.dataset.tema; try { localStorage.removeItem('climajac-tema') } catch {} }
  else { document.documentElement.dataset.tema = t; try { localStorage.setItem('climajac-tema', t) } catch {} }
  document.querySelector('meta[name=theme-color]').content = esOscuro() ? '#0e1420' : '#153ee8'
  redibujar && redibujar()
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (!document.documentElement.dataset.tema) ponerTema('auto') })

/* ===== Formatos en horario de Madrid ===== */
const fmt = opts => new Intl.DateTimeFormat('es-ES', { timeZone: ZONA, ...opts }).format
const hora = fmt({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const fecha = fmt({ day: '2-digit', month: '2-digit', year: 'numeric' })
const diaCorto = fmt({ weekday: 'short', day: '2-digit', month: '2-digit' })
const partes = new Intl.DateTimeFormat('en-GB', { timeZone: ZONA, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
function madrid(ms) {
  const o = {}
  for (const p of partes.formatToParts(ms)) o[p.type] = p.type === 'weekday' ? p.value : +p.value
  return o
}
const dos = n => String(n).padStart(2, '0')
const num = (v, d = 1) => Number.isFinite(v) ? v.toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—'
function hace(ms) {
  const min = Math.max(0, Math.round(ms / 60000))
  if (min < 1) return 'ahora'
  if (min < 60) return 'hace ' + min + ' min'
  const h = Math.floor(min / 60)
  if (h < 24) return 'hace ' + h + ' h'
  const d = Math.floor(h / 24)
  return 'hace ' + d + (d === 1 ? ' día' : ' días')
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/* ===== Estado ===== */
let periodo = 24, confort = false, orden = 'aula', filtro = ''
let seleccion = null   // null = todavía no se ha elegido nada (se proponen las dos primeras)
try { const g = localStorage.getItem('climajac-comparar'); if (g) seleccion = new Set(JSON.parse(g)) } catch {}
let ultimoResumen = []
let refEstado = null      // hora de referencia del estado: la de la copia guardada si no hay conexión
let redibujar = null
let turno = 0
const vista = document.querySelector('#vista')
const aviso = document.querySelector('#aviso')

function situacion(a) {
  if (!a.ultima) return { n: 3, texto: 'Sin datos', color: 'var(--muted)' }
  const edad = ((refEstado || Date.now()) - a.ultima) / 60000
  if (edad <= MIN_AL_DIA) return { n: 0, texto: '', color: 'var(--ok)' }
  if (edad <= MIN_SIN_SENAL) return { n: 1, texto: 'Retraso', color: 'var(--warn)' }
  return { n: 2, texto: 'Sin señal', color: 'var(--bad)' }
}

function mostrarAviso(texto, reintentar) {
  if (!texto) { aviso.hidden = true; return }
  aviso.hidden = false
  aviso.textContent = texto
  if (reintentar) {
    const b = document.createElement('button')
    b.type = 'button'; b.textContent = 'Reintentar'; b.onclick = () => mostrar()
    aviso.append(b)
  }
}

async function obtenerResumen() {
  const r = await resumen()
  ultimoResumen = r.datos
  refEstado = r.copia || null
  if (r.copia) mostrarAviso('Sin conexión con el servidor. Se muestran los datos guardados de las ' + hora(r.copia) + ' del ' + fecha(r.copia) + '.', true)
  else mostrarAviso('')
  return r.datos
}

/* ===== Avisos ===== */
let avisosAbiertos = false
function resumenAvisos(avisos) {
  const tipos = {}
  for (const v of avisos) { const t = v.texto.split(':')[0].replace(/ desde.*/, ''); tipos[t] = (tipos[t] || 0) + 1 }
  return Object.entries(tipos).map(([t, n]) => (n > 1 ? n + ' × ' : '') + t.toLowerCase()).join(', ')
}
function calcularAvisos(lista) {
  const salida = []
  for (const a of lista) {
    if (a.rechazos > 0) salida.push({ aula: a.aula, color: 'var(--warn)', texto: 'Revisar sensor: ' + a.rechazos + (a.rechazos === 1 ? ' lectura rechazada' : ' lecturas rechazadas') + ' en 24 h (valores imposibles)', orden: 0.5 })
    if (a.s.n === 2) { salida.push({ aula: a.aula, color: 'var(--bad)', texto: 'Sin señal desde las ' + hora(a.ultima) + ((refEstado || Date.now()) - a.ultima > 864e5 ? ' del ' + fecha(a.ultima) : ''), orden: 0 }); continue }
    if (a.s.n === 3) continue
    if (Number.isFinite(a.temp) && a.temp < AVISO.frio) salida.push({ aula: a.aula, color: '#2c6fd6', texto: 'Frío: ' + num(a.temp) + ' °C (menos de ' + AVISO.frio + ' °C)', orden: 1 })
    if (Number.isFinite(a.temp) && a.temp > AVISO.calor) salida.push({ aula: a.aula, color: '#e0541a', texto: 'Calor: ' + num(a.temp) + ' °C (más de ' + AVISO.calor + ' °C)', orden: 1 })
    if (Number.isFinite(a.hr) && a.hr < AVISO.seco) salida.push({ aula: a.aula, color: 'var(--warn)', texto: 'Aire seco: ' + num(a.hr, 0) + ' % (menos de ' + AVISO.seco + ' %)', orden: 2 })
    if (Number.isFinite(a.hr) && a.hr > AVISO.humedo) salida.push({ aula: a.aula, color: 'var(--warn)', texto: 'Humedad alta: ' + num(a.hr, 0) + ' % (más de ' + AVISO.humedo + ' %)', orden: 2 })
  }
  return salida.sort((x, y) => x.orden - y.orden || x.aula.localeCompare(y.aula, 'es'))
}

/* ===== Inicio: lista de aulas ===== */
async function inicio(id) {
  const aulas = await obtenerResumen()
  if (id !== turno) return
  const lista = aulas.map(a => ({ ...a, s: situacion(a) }))
  const alDia = lista.filter(a => a.s.n === 0).length
  const hayZonas = lista.some(a => a.zona)
  const avisos = calcularAvisos(lista)
  vista.innerHTML = '<h1>Aulas</h1><p class="sub">' + alDia + ' de ' + lista.length + ' al día · Consulta ' + hora(Date.now()) + '</p>' +
    consejoInstalar() +
    (avisos.length ? '<details class="card avisos"' + (avisosAbiertos ? ' open' : '') + '><summary>' + avisos.length + (avisos.length === 1 ? ' aviso' : ' avisos') + ' <span>· ' + resumenAvisos(avisos) + '</span></summary><ul>' + avisos.map(v =>
      '<li><a href="#aula/' + encodeURIComponent(v.aula) + '"><i class="dot" style="background:' + v.color + '" aria-hidden="true"></i><b>' + esc(v.aula) + '</b> · ' + esc(v.texto) + '</a></li>').join('') + '</ul></details>' : '') +
    '<div class="row"><input type="search" placeholder="Buscar aula" aria-label="Buscar aula"><select aria-label="Ordenar"><option value="aula">' + (hayZonas ? 'Por planta' : 'Por aula') + '</option><option value="temp">Más calor</option><option value="frio">Más frío</option><option value="hr">Más humedad</option></select></div>' +
    '<div class="card list"></div><a class="btn" href="#informes">↓ Informe mensual</a>'
  const caja = vista.querySelector('.list')
  const plegable = vista.querySelector('details.avisos')
  if (plegable) plegable.ontoggle = () => { avisosAbiertos = plegable.open }
  enlazarConsejo()
  const fila = a => {
    const sinDato = a.s.n >= 2
    return '<a class="entry" href="#aula/' + encodeURIComponent(a.aula) + '"><span class="aula"><i class="dot" style="background:' + a.s.color + '" aria-hidden="true"></i>' + esc(a.aula) + '</span>' +
      '<strong>' + (sinDato ? '—' : num(a.temp) + ' °C') + '</strong><span class="col-tend">' + (sinDato ? '' : tendencia(a)) + '</span><span class="col-hr">' + (sinDato ? '—' : num(a.hr, 0) + ' %') + '</span>' +
      '<small>' + (a.s.texto ? a.s.texto + ' ' : '') + (a.ultima ? hora(a.ultima) : '') + '</small><span aria-hidden="true">›</span></a>'
  }
  function pintar() {
    const valor = (a, k) => a.s.n >= 2 || !Number.isFinite(a[k]) ? null : a[k]
    lista.sort((a, b) => {
      if (orden === 'aula') return a.aula.localeCompare(b.aula, 'es')
      const k = orden === 'frio' ? 'temp' : orden
      const va = valor(a, k), vb = valor(b, k)
      if (va === null) return 1
      if (vb === null) return -1
      return orden === 'frio' ? va - vb : vb - va
    })
    const visibles = lista.filter(a => a.aula.toLowerCase().includes(filtro.toLowerCase()))
    let cuerpo = ''
    if (!visibles.length) cuerpo = '<p class="vacio">' + (lista.length ? 'Ninguna aula coincide con la búsqueda.' : 'Todavía no hay aulas activas.') + '</p>'
    else if (orden === 'aula' && hayZonas) {
      const grupos = new Map()
      for (const a of visibles) { const z = a.zona || SIN_ZONA; if (!grupos.has(z)) grupos.set(z, []); grupos.get(z).push(a) }
      const zonas = [...grupos.keys()].sort((a, b) => (a === SIN_ZONA) - (b === SIN_ZONA) || a.localeCompare(b, 'es'))
      cuerpo = zonas.map(z => '<div class="zona">' + esc(z) + '</div>' + grupos.get(z).map(fila).join('')).join('')
    } else cuerpo = visibles.map(fila).join('')
    caja.innerHTML = '<div class="entry cab-lista"><span>Aula</span><span>Temp.</span><span class="col-tend" title="Tendencia de las últimas 2 h"><span class="largo">Tendencia</span><span class="corto" aria-hidden="true">Tend.</span></span><span class="col-hr"><span class="largo">Humedad</span><span class="corto" aria-hidden="true">Hum.</span></span><span>Lectura</span></div>' + cuerpo
  }
  const input = vista.querySelector('input'), select = vista.querySelector('select')
  input.value = filtro; select.value = orden
  input.oninput = () => { filtro = input.value; pintar() }
  select.onchange = () => { orden = select.value; pintar() }
  pintar()
}

/* ===== Gráficas (canvas) ===== */
function ticksNice(lo, hi, n) {
  const bruto = (hi - lo) / n
  const mag = Math.pow(10, Math.floor(Math.log10(bruto)))
  const f = bruto / mag
  const paso = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag
  const t = []
  for (let v = Math.floor(lo / paso) * paso; v <= Math.ceil(hi / paso) * paso + paso / 2; v += paso) t.push(+v.toFixed(6))
  return t
}

function grafica(k, series, desde, hasta, agregado) {
  const titulo = k === 'temp' ? 'Temperatura' : 'Humedad relativa'
  const unidad = k === 'temp' ? '°C' : '%'
  const dec = k === 'temp' ? 1 : 0
  const panel = document.createElement('div')
  panel.className = 'card'
  let texto = ''
  const conDatos = series.filter(s => s.puntos.some(d => Number.isFinite(d[k])))
  if (series.length === 1 && conDatos.length) {
    const v = series[0].puntos.map(d => d[k]).filter(Number.isFinite)
    texto = 'Mín. ' + num(Math.min(...v), dec) + ' · Máx. ' + num(Math.max(...v), dec) + ' · Media ' + num(v.reduce((a, b) => a + b, 0) / v.length, dec) + (agregado ? ' (de medias horarias)' : '')
  }
  panel.innerHTML = '<h2>' + titulo + ' (' + unidad + ')</h2><small>' + texto + '</small><canvas tabindex="0" role="img"></canvas><output>Toca o pasa el ratón por la gráfica para ver las lecturas</output>'
  vista.querySelector('.charts').append(panel)
  const canvas = panel.querySelector('canvas'), out = panel.querySelector('output')
  if (!conDatos.length) {
    canvas.replaceWith(Object.assign(document.createElement('p'), { className: 'vacio', textContent: 'Sin lecturas en este periodo.' }))
    out.remove()
    return () => {}
  }
  // Se dibuja después, cuando todas las gráficas ya están colocadas y tienen su ancho final.
  return () => {
  const css = getComputedStyle(document.body)
  const cTexto = css.getPropertyValue('--muted').trim(), cLinea = css.getPropertyValue('--line').trim(), cTinta = css.getPropertyValue('--ink').trim()
  const dpr = Math.max(1, window.devicePixelRatio || 1)
  const w = canvas.clientWidth, h = canvas.clientHeight
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr)
  const ctx = canvas.getContext('2d')
  ctx.scale(dpr, dpr)
  const m = { l: 40, r: 12, t: 10, b: 26 }

  // Escala vertical
  const valores = conDatos.flatMap(s => s.puntos.map(d => d[k]).filter(Number.isFinite))
  if (confort) valores.push(...CONFORT[k])
  let lo = Math.min(...valores), hi = Math.max(...valores)
  const minSpan = k === 'temp' ? 4 : 10
  if (hi - lo < minSpan) { const c = (hi + lo) / 2; lo = c - minSpan / 2; hi = c + minSpan / 2 }
  if (k === 'hr') { lo = Math.max(0, lo); hi = Math.min(100, hi) }
  const tk = ticksNice(lo, hi, 4)
  const dl = tk[0], dh = tk[tk.length - 1]
  const x = t => m.l + (t - desde) / (hasta - desde) * (w - m.l - m.r)
  const y = v => m.t + (1 - (v - dl) / (dh - dl)) * (h - m.t - m.b)

  ctx.font = '11px system-ui, sans-serif'
  if (confort) {
    const [b0, b1] = CONFORT[k]
    ctx.fillStyle = css.getPropertyValue('--band').trim()
    ctx.fillRect(m.l, y(b1), w - m.l - m.r, y(b0) - y(b1))
    // Horario del centro: franja suave de 8:30 a 22:00, de lunes a viernes
    ctx.fillStyle = esOscuro() ? 'rgba(148,186,255,.09)' : 'rgba(21,62,232,.06)'
    const paso = 15 * 60e3
    let inicio = null
    for (let t = Math.floor(desde / paso) * paso; t <= hasta + paso; t += paso) {
      const p = madrid(t), min = p.hour * 60 + p.minute
      const dentro = t <= hasta && LABORABLES.includes(p.weekday) && min >= HORARIO.desde && min < HORARIO.hasta
      if (dentro && inicio === null) inicio = Math.max(t, desde)
      if (!dentro && inicio !== null) { ctx.fillRect(x(inicio), m.t, x(Math.min(t, hasta)) - x(inicio), h - m.t - m.b); inicio = null }
    }
  }
  // Rejilla horizontal y eje Y
  ctx.textAlign = 'right'
  for (const v of tk) {
    ctx.fillStyle = cLinea
    ctx.fillRect(m.l, Math.round(y(v)), w - m.l - m.r, 1)
    ctx.fillStyle = cTexto
    ctx.fillText(num(v, Number.isInteger(v) ? 0 : 1), m.l - 6, y(v) + 4)
  }
  // Eje X: horas en punto de Madrid
  const horas = (hasta - desde) / 3600e3
  const maxMarcas = Math.max(2, Math.floor((w - m.l - m.r) / 58))
  const paso = [1, 2, 3, 6, 12, 24, 48, 72, 168].find(p => horas / p <= maxMarcas) || 168
  ctx.textAlign = 'center'
  for (let t = Math.ceil(desde / 3600e3) * 3600e3; t <= hasta; t += 3600e3) {
    const p = madrid(t)
    if (paso <= 24) { if (p.hour % paso) continue }
    else {
      const dia = Math.floor(Date.UTC(p.year, p.month - 1, p.day) / 864e5)
      if (p.hour !== 0 || dia % (paso / 24)) continue
    }
    const xx = x(t)
    if (xx < m.l + 12 || xx > w - m.r - 8) continue
    ctx.fillStyle = cLinea
    ctx.fillRect(Math.round(xx), h - m.b, 1, 4)
    ctx.fillStyle = cTexto
    ctx.fillText(p.hour === 0 ? dos(p.day) + '/' + dos(p.month) : dos(p.hour) + ':00', xx, h - 8)
  }
  // Líneas: se cortan si falta una lectura
  const hueco = agregado ? 2.5 * 3600e3 : 40 * 60e3
  for (const s of conDatos) {
    const pts = s.puntos.filter(d => Number.isFinite(d[k]))
    ctx.strokeStyle = ctx.fillStyle = s.color
    ctx.lineWidth = 2
    ctx.lineJoin = ctx.lineCap = 'round'
    let tramo = []
    const cerrar = () => {
      if (tramo.length === 1) { ctx.beginPath(); ctx.arc(x(tramo[0].t), y(tramo[0][k]), 2.5, 0, 7); ctx.fill() }
      else if (tramo.length) { ctx.beginPath(); tramo.forEach((d, i) => ctx[i ? 'lineTo' : 'moveTo'](x(d.t), y(d[k]))); ctx.stroke() }
      tramo = []
    }
    pts.forEach((d, i) => { if (i && d.t - pts[i - 1].t > hueco) cerrar(); tramo.push(d) })
    cerrar()
  }
  const base = ctx.getImageData(0, 0, canvas.width, canvas.height)

  // Lectura al pasar el ratón o con las flechas
  const ref = conDatos[0].puntos.filter(d => Number.isFinite(d[k]))
  let idx = ref.length - 1
  function marcar(t) {
    ctx.putImageData(base, 0, 0)
    const textos = []
    let xx = null
    for (const s of conDatos) {
      const pts = s.puntos.filter(d => Number.isFinite(d[k]))
      let mejor = pts[0]
      for (const d of pts) if (Math.abs(d.t - t) < Math.abs(mejor.t - t)) mejor = d
      if (Math.abs(mejor.t - t) > hueco) continue
      xx = x(mejor.t)
      ctx.fillStyle = s.color
      ctx.beginPath(); ctx.arc(xx, y(mejor[k]), 4, 0, 7); ctx.fill()
      textos.push((conDatos.length > 1 ? s.aula + ': ' : '') + num(mejor[k], dec) + ' ' + unidad + ' · ' +
        (agregado ? 'media de ' + diaCorto(mejor.t) + ' ' + hora(mejor.t) : diaCorto(mejor.t) + ' ' + hora(mejor.t)))
    }
    if (xx !== null) { ctx.fillStyle = cTinta; ctx.globalAlpha = .35; ctx.fillRect(Math.round(xx), m.t, 1, h - m.t - m.b); ctx.globalAlpha = 1 }
    out.textContent = textos.length ? textos.join(' | ') : 'Sin lectura en ese momento'
  }
  canvas.onpointermove = canvas.onpointerdown = e => marcar(desde + (e.offsetX - m.l) / (w - m.l - m.r) * (hasta - desde))
  canvas.onpointerleave = () => ctx.putImageData(base, 0, 0)
  canvas.onkeydown = e => {
    const mapa = { ArrowLeft: -1, ArrowRight: 1, Home: -1e9, End: 1e9 }
    if (!(e.key in mapa)) return
    e.preventDefault()
    idx = Math.max(0, Math.min(ref.length - 1, idx + mapa[e.key]))
    marcar(ref[idx].t)
  }
  const ult = ref[ref.length - 1]
  canvas.setAttribute('aria-label', titulo + (conDatos.length > 1 ? ' de ' + conDatos.map(s => s.aula).join(', ') : '') +
    ': de ' + num(Math.min(...valores), dec) + ' a ' + num(Math.max(...valores), dec) + ' ' + unidad + '. Última: ' + num(ult[k], dec) + ' ' + unidad + '. Usa las flechas para recorrer las lecturas.')
  }
}
function graficas(series, desde, hasta, agregado) {
  const dibujos = [grafica('temp', series.temp, desde, hasta, agregado), grafica('hr', series.hr, desde, hasta, agregado)]
  dibujos.forEach(d => d())
}

/* ===== Encendido de la calefacción (hoy) =====
   Empieza a calentarse cuando la temperatura sube al menos 0,4 °C en 75 min sin bajar del punto de partida.
   La hora de encendido es el último mínimo antes de esa subida. */
const ENCENDIDO = { subida: 0.4, ventanaMin: 75 }
function encendidoHoy(datos) {
  const hoy = fecha(Date.now())
  const pts = datos.filter(d => Number.isFinite(d.temp) && fecha(d.t) === hoy)
  for (let i = 0; i < pts.length; i++) {
    let ok = false
    for (let j = i + 1; j < pts.length && pts[j].t - pts[i].t <= ENCENDIDO.ventanaMin * 60e3; j++) {
      if (pts[j].temp < pts[i].temp) break
      if (pts[j].temp - pts[i].temp >= ENCENDIDO.subida - 1e-9) { ok = true; break }
    }
    if (!ok) continue
    while (i + 1 < pts.length && pts[i + 1].temp <= pts[i].temp) i++
    const inicio = pts[i]
    const llegada = pts.slice(i).find(d => d.temp >= CONFORT.temp[0])
    const maxima = Math.max(...pts.slice(i).map(d => d.temp))
    return { inicio, llegada, maxima }
  }
  return null
}
function textoEncendido(e) {
  if (!e) return 'Hoy no se ha detectado el encendido de la calefacción.'
  let t = 'Hoy empezó a calentarse hacia las ' + hora(e.inicio.t) + ' (' + num(e.inicio.temp) + ' °C)'
  if (e.inicio.temp >= CONFORT.temp[0]) return t + '.'
  if (e.llegada) return t + ' y llegó a ' + CONFORT.temp[0] + ' °C a las ' + hora(e.llegada.t) + ' (' + duracion(e.llegada.t - e.inicio.t) + ' después).'
  return t + '; todavía no ha llegado a ' + CONFORT.temp[0] + ' °C (máxima ' + num(e.maxima) + ' °C).'
}
function duracion(ms) {
  const min = Math.round(ms / 60000)
  return min < 60 ? min + ' min' : Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : '')
}

/* ===== Tendencia en la tabla: pendiente de las 2 h anteriores a cada lectura (°C/h) ===== */
function pendientes(datos, agregado) {
  const pts = datos.filter(d => Number.isFinite(d.temp))
  const minimo = agregado ? 3 : 4, ventana = 2 * 3600e3
  const salida = new Map()
  let ini = 0
  for (let i = 0; i < pts.length; i++) {
    while (pts[i].t - pts[ini].t > ventana) ini++
    const n = i - ini + 1
    if (n < minimo) continue
    let sx = 0, sy = 0, sxx = 0, sxy = 0
    for (let j = ini; j <= i; j++) {
      const xh = (pts[j].t - pts[i].t) / 3600e3, yv = pts[j].temp
      sx += xh; sy += yv; sxx += xh * xh; sxy += xh * yv
    }
    const den = n * sxx - sx * sx
    if (den > 0) salida.set(pts[i].t, (n * sxy - sx * sy) / den)
  }
  return salida
}
function celdaTendencia(p) {
  if (!Number.isFinite(p)) return '<td class="tend-tabla">—</td>'
  const t = datosTendencia({ pend: p })
  const r = Math.round(p * 10) / 10
  const signo = r > 0 ? '+' : r < 0 ? '−' : ''
  return '<td class="tend-tabla"><span style="color:' + t.color + '">' + t.flecha + '</span> ' + signo + num(Math.abs(p)) + ' °C/h</td>'
}

/* ===== Detalle de un aula y comparativa ===== */
function controlesPeriodo() {
  return '<div class="period" role="group" aria-label="Periodo">' + Object.entries(PERIODOS).map(([p, t]) =>
    '<button type="button" data-p="' + p + '" class="' + (+p === periodo ? 'active' : '') + '" aria-pressed="' + (+p === periodo) + '">' + t + '</button>').join('') + '</div>' +
    '<label><input id="confort" type="checkbox" ' + (confort ? 'checked' : '') + '> Mostrar confort y horario del centro</label>' +
    (periodo > 72 ? '<p class="sub">Medias horarias calculadas en el servidor.</p>' : '')
}
function enlazarControles(id) {
  vista.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { periodo = +b.dataset.p; mostrar() })
  vista.querySelector('#confort').onchange = e => { confort = e.target.checked; redibujar && redibujar() }
}

async function detalle(id, aula) {
  const hasta = Date.now(), desde = hasta - periodo * 3600e3
  // Para el encendido de hoy hacen falta las lecturas individuales desde medianoche
  const necesitaHoy = periodo !== 24 && periodo !== 48
  const [s, , hoyS] = await Promise.all([serie(aula, periodo), obtenerResumen().catch(() => null), necesitaHoy ? serie(aula, 24).catch(() => null) : null])
  const encendido = encendidoHoy((hoyS || s).datos)
  if (id !== turno) return
  const info = ultimoResumen.find(a => a.aula === aula)
  const est = info ? situacion(info) : { n: 3, texto: 'Sin datos' }
  const actual = info && est.n < 2 ? info : null
  vista.innerHTML = '<a href="#inicio">‹ Aulas</a><div class="titulo-aula"><h1>Aula ' + esc(aula) + '</h1><button type="button" id="compartir">Compartir</button></div>' +
    '<p class="sub">' + (info && info.ultima ? 'Última lectura · ' + fecha(info.ultima) + ' ' + hora(info.ultima) + ' (' + hace((refEstado || Date.now()) - info.ultima) + ')' + (est.texto ? ' · ' + est.texto : '') : 'Sin lecturas todavía') + '</p>' +
    '<p class="encendido">🔥 ' + textoEncendido(encendido) + '</p>' +
    (info && info.rechazos > 0 ? '<p class="aviso">Revisar sensor: ' + info.rechazos + (info.rechazos === 1 ? ' lectura rechazada' : ' lecturas rechazadas') + ' en las últimas 24 h por valores imposibles.</p>' : '') +
    '<div class="pair"><div class="card">Temperatura<b>' + (actual ? num(actual.temp) + ' °C' : '—') + '</b>' + (actual && datosTendencia(actual) ? '<small>' + datosTendencia(actual).flecha + ' ' + datosTendencia(actual).texto + '</small>' : '') + '</div><div class="card">Humedad<b>' + (actual ? num(actual.hr, 0) + ' %' : '—') + '</b></div></div>' +
    controlesPeriodo() + '<div class="charts"></div>' +
    '<details><summary>Ver los datos en tabla</summary><div class="scroll"></div></details>'
  enlazarControles(id)
  vista.querySelector('#compartir').onclick = e => compartir(aula, e.currentTarget)
  s.color = null; s.puntos = s.datos
  redibujar = () => {
    vista.querySelector('.charts').replaceChildren()
    graficas({ temp: [{ ...s, color: '#eb6417' }], hr: [{ ...s, color: '#2783ee' }] }, desde, hasta, s.agregado)
  }
  redibujar()
  const pend = pendientes(s.datos, s.agregado)
  const filas = s.datos.slice(-400).reverse()
  vista.querySelector('.scroll').innerHTML = filas.length
    ? '<p class="sub">Tendencia: cuánto sube (+) o baja (−) la temperatura por hora, calculada con las lecturas de las 2 horas anteriores. Por debajo de ' + num(TENDENCIA_MIN, 2) + ' °C/h se considera estable (→).</p>' +
      '<table><thead><tr><th>' + (s.agregado ? 'Hora (media horaria)' : 'Fecha y hora') + '</th><th>°C</th><th>Tendencia</th><th>HR %</th></tr></thead><tbody>' +
      filas.map(d => '<tr><td>' + fecha(d.t) + ' ' + hora(d.t) + '</td><td>' + num(d.temp) + '</td>' + celdaTendencia(pend.get(d.t)) + '<td>' + num(d.hr, 0) + '</td></tr>').join('') + '</tbody></table>'
    : '<p class="vacio">Sin lecturas en este periodo.</p>'
}

/* ===== Mapa de calor ===== */
let modoComparar = 'grafica', variableMapa = 'temp'
const PERIODOS_MAPA = { 24: '24 h', 48: '48 h', 168: '1 sem' }
const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16))
const mezcla = (a, b, f) => a.map((v, i) => Math.round(v + (b[i] - v) * f))
function escalaColor(k, v) {
  const oscuro = esOscuro()
  if (k === 'temp') {
    // Divergente: azul (frío) · neutro en 23 °C · naranja (calor)
    const frio = hex('#2c6fd6'), neutro = hex(oscuro ? '#3b4252' : '#ece9e0'), calor = hex('#e0541a')
    const f = Math.max(-1, Math.min(1, (v - 23) / 7))
    return 'rgb(' + (f < 0 ? mezcla(neutro, frio, -f) : mezcla(neutro, calor, f)) + ')'
  }
  // Secuencial: un solo tono, de claro (seco) a oscuro (húmedo)
  const claro = hex(oscuro ? '#1d2a44' : '#e6f0fd'), fuerte = hex(oscuro ? '#8fc2ff' : '#0b4fb3')
  return 'rgb(' + mezcla(claro, fuerte, Math.max(0, Math.min(1, (v - 25) / 55))) + ')'
}

async function mapa(id, nombres, zonaDe) {
  const horasMapa = PERIODOS_MAPA[periodo] ? periodo : 24
  const caja = vista.querySelector('.charts')
  const datos = await mapaCalor(horasMapa)
  if (id !== turno) return
  const filas = [...nombres].sort((a, b) => (zonaDe(a) || '~').localeCompare(zonaDe(b) || '~', 'es') || a.localeCompare(b, 'es'))
  redibujar = () => {
    const k = variableMapa, unidad = k === 'temp' ? '°C' : '%', dec = k === 'temp' ? 1 : 0
    caja.innerHTML = '<div class="card mapa"><h2>' + (k === 'temp' ? 'Temperatura' : 'Humedad relativa') + ' · medias horarias</h2>' +
      '<canvas tabindex="0" role="img"></canvas><div class="leyenda-mapa"></div><output>Toca o pasa el ratón por una casilla para ver su valor</output></div>'
    const canvas = caja.querySelector('canvas'), out = caja.querySelector('output')
    const css = getComputedStyle(document.body)
    const cTexto = css.getPropertyValue('--muted').trim(), cTinta = css.getPropertyValue('--ink').trim(), cPapel = css.getPropertyValue('--paper').trim(), cLinea = css.getPropertyValue('--line').trim()
    const hasta = Math.floor(Date.now() / 3600e3) * 3600e3, desde = hasta - (horasMapa - 1) * 3600e3
    const m = { l: 52, r: 8, t: 8, b: 24 }, alto = 26
    let y0 = m.t
    const zonas = []
    const pos = filas.map(a => {
      const z = zonaDe(a) || ''
      if (z && (!zonas.length || zonas[zonas.length - 1].z !== z)) { if (zonas.length) y0 += 8; zonas.push({ z, y: y0 }); y0 += 18 }
      const y = y0; y0 += alto
      return { a, y }
    })
    const w = canvas.clientWidth, h = y0 + m.b
    canvas.style.height = h + 'px'
    const dpr = Math.max(1, devicePixelRatio || 1)
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr)
    const ctx = canvas.getContext('2d'); ctx.scale(dpr, dpr)
    const anchoCelda = (w - m.l - m.r) / horasMapa
    const x = t => m.l + (t - desde) / 3600e3 * anchoCelda
    ctx.font = '600 11px system-ui, sans-serif'
    for (const { z, y } of zonas) { ctx.fillStyle = cTexto; ctx.textAlign = 'left'; ctx.fillText(z, 0, y + 12) }
    const indice = new Map()
    let lo = Infinity, hi = -Infinity
    for (const { a, y } of pos) {
      ctx.font = '600 12px system-ui, sans-serif'; ctx.fillStyle = cTinta; ctx.textAlign = 'left'
      ctx.fillText(a, 0, y + alto / 2 + 4)
      ctx.fillStyle = cLinea; ctx.fillRect(m.l, y + 1, w - m.l - m.r, alto - 2)
      ctx.fillStyle = cPapel; ctx.fillRect(m.l + 1, y + 2, w - m.l - m.r - 2, alto - 4)
      for (const d of datos[a] || []) {
        if (d.t < desde || !Number.isFinite(d[k])) continue
        lo = Math.min(lo, d[k]); hi = Math.max(hi, d[k])
        ctx.fillStyle = escalaColor(k, d[k])
        // 1 px de separación entre casillas cuando caben
        const sep = anchoCelda >= 6 ? 1 : 0
        ctx.fillRect(x(d.t), y + 1, Math.max(1, anchoCelda - sep), alto - 2)
        indice.set(a + '|' + d.t, d)
      }
    }
    // Eje de horas
    const maxMarcas = Math.max(2, Math.floor((w - m.l - m.r) / 58))
    const paso = [1, 2, 3, 6, 12, 24, 48].find(p => horasMapa / p <= maxMarcas) || 48
    ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = cTexto
    for (let t = desde; t <= hasta; t += 3600e3) {
      const p = madrid(t)
      if (paso <= 24 ? p.hour % paso : (p.hour || Math.floor(Date.UTC(p.year, p.month - 1, p.day) / 864e5) % (paso / 24))) continue
      const xx = x(t) + anchoCelda / 2
      if (xx < m.l + 14 || xx > w - m.r - 14) continue
      ctx.fillText(p.hour === 0 ? dos(p.day) + '/' + dos(p.month) : dos(p.hour) + ':00', xx, h - 8)
    }
    const base = ctx.getImageData(0, 0, canvas.width, canvas.height)
    // Leyenda
    const pasos = k === 'temp' ? [15, 17, 19, 21, 23, 25, 27, 29, 31] : [25, 35, 45, 55, 65, 75, 85]
    caja.querySelector('.leyenda-mapa').innerHTML = '<span>' + (k === 'temp' ? 'Más frío' : 'Más seco') + '</span>' +
      pasos.map(v => '<i style="background:' + escalaColor(k, v) + '" title="' + v + ' ' + unidad + '"></i>').join('') +
      '<span>' + (k === 'temp' ? 'Más calor' : 'Más húmedo') + '</span><span class="sub">' + pasos[0] + '–' + pasos[pasos.length - 1] + ' ' + unidad + (k === 'temp' ? ' · neutro en 23 °C' : '') + '</span>'
    function marcar(px, py) {
      ctx.putImageData(base, 0, 0)
      const fila = pos.find(p => py >= p.y && py < p.y + alto)
      const t = desde + Math.floor((px - m.l) / anchoCelda) * 3600e3
      const d = fila && indice.get(fila.a + '|' + t)
      if (!fila || px < m.l) { out.textContent = ''; return }
      ctx.strokeStyle = cTinta; ctx.lineWidth = 2
      ctx.strokeRect(x(t), fila.y + 1, Math.max(2, anchoCelda), alto - 2)
      out.textContent = fila.a + ' · ' + diaCorto(t) + ' de ' + hora(t) + ' a ' + hora(t + 3600e3) + ' · ' + (d ? num(d[k], dec) + ' ' + unidad : 'sin lecturas')
    }
    canvas.onpointermove = canvas.onpointerdown = e => marcar(e.offsetX, e.offsetY)
    canvas.onpointerleave = () => ctx.putImageData(base, 0, 0)
    canvas.setAttribute('aria-label', 'Mapa de calor de ' + (k === 'temp' ? 'temperatura' : 'humedad') + ' de ' + filas.length + ' aulas, ' + PERIODOS_MAPA[horasMapa] +
      (Number.isFinite(lo) ? '. Valores de ' + num(lo, dec) + ' a ' + num(hi, dec) + ' ' + unidad : '. Sin lecturas') + '. Los datos también están en la tabla de cada aula.')
  }
  redibujar()
}

async function comparar(id) {
  const aulas = await obtenerResumen()
  if (id !== turno) return
  const zonaDe = a => (aulas.find(x => x.aula === a) || {}).zona
  if (modoComparar === 'mapa') {
    const nombres = aulas.map(a => a.aula)
    if (!PERIODOS_MAPA[periodo]) periodo = 24
    vista.innerHTML = '<h1>Comparar aulas</h1>' + selectorModo() +
      '<div class="period" role="group" aria-label="Periodo">' + Object.entries(PERIODOS_MAPA).map(([p, t]) =>
        '<button type="button" data-p="' + p + '" class="' + (+p === periodo ? 'active' : '') + '" aria-pressed="' + (+p === periodo) + '">' + t + '</button>').join('') + '</div>' +
      '<div class="period" role="group" aria-label="Variable">' + [['temp', 'Temperatura'], ['hr', 'Humedad']].map(([v, t]) =>
        '<button type="button" data-v="' + v + '" class="' + (v === variableMapa ? 'active' : '') + '" aria-pressed="' + (v === variableMapa) + '">' + t + '</button>').join('') + '</div>' +
      '<div class="charts"><p class="vacio">Cargando…</p></div>'
    enlazarModo()
    vista.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { periodo = +b.dataset.p; mostrar() })
    vista.querySelectorAll('[data-v]').forEach(b => b.onclick = () => {
      variableMapa = b.dataset.v
      vista.querySelectorAll('[data-v]').forEach(o => { o.classList.toggle('active', o === b); o.setAttribute('aria-pressed', o === b) })
      redibujar && redibujar()
    })
    await mapa(id, nombres, zonaDe)
    return
  }
  await compararGraficas(id, aulas)
}
function selectorModo() {
  return '<div class="period modo" role="group" aria-label="Vista">' + [['grafica', 'Gráficas'], ['mapa', 'Mapa de calor']].map(([v, t]) =>
    '<button type="button" data-modo="' + v + '" class="' + (v === modoComparar ? 'active' : '') + '" aria-pressed="' + (v === modoComparar) + '">' + t + '</button>').join('') + '</div>'
}
function enlazarModo() {
  vista.querySelectorAll('[data-modo]').forEach(b => b.onclick = () => { modoComparar = b.dataset.modo; mostrar() })
}

async function compararGraficas(id, aulas) {
  const nombres = aulas.map(a => a.aula).sort((a, b) => a.localeCompare(b, 'es'))
  seleccion = seleccion ? new Set([...seleccion].filter(a => nombres.includes(a))) : new Set(nombres.slice(0, 2))
  const elegidas = nombres.filter(a => seleccion.has(a))
  const hasta = Date.now(), desde = hasta - periodo * 3600e3
  vista.innerHTML = '<h1>Comparar aulas</h1>' + selectorModo() + '<p class="sub">Elige hasta ' + MAX_COMPARAR + ' aulas.</p><div class="legend">' +
    nombres.map(a => '<label><input type="checkbox" value="' + esc(a) + '" ' + (seleccion.has(a) ? 'checked' : '') + '> ' + esc(a) + '</label>').join('') + '</div>' +
    controlesPeriodo() + '<div class="charts"><p class="vacio">Cargando…</p></div>'
  enlazarControles(id)
  enlazarModo()
  vista.querySelectorAll('.legend input').forEach(b => b.onchange = () => {
    if (b.checked && seleccion.size >= MAX_COMPARAR) { b.checked = false; mostrarAviso('Puedes comparar hasta ' + MAX_COMPARAR + ' aulas a la vez.'); return }
    b.checked ? seleccion.add(b.value) : seleccion.delete(b.value)
    try { localStorage.setItem('climajac-comparar', JSON.stringify([...seleccion])) } catch {}
    mostrar()
  })
  const series = await Promise.all(elegidas.map(a => serie(a, periodo)))
  if (id !== turno) return
  series.forEach((s, i) => {
    s.color = COLORES[i]; s.puntos = s.datos
    const etiqueta = vista.querySelector('.legend input[value="' + CSS.escape(s.aula) + '"]')
    if (etiqueta) etiqueta.parentElement.style.borderBottomColor = s.color
  })
  redibujar = () => {
    const caja = vista.querySelector('.charts')
    caja.replaceChildren()
    if (!series.length) { caja.innerHTML = '<p class="vacio">Selecciona las aulas que quieras comparar.</p>'; return }
    graficas({ temp: series, hr: series }, desde, hasta, periodo > 72)
  }
  redibujar()
}

/* ===== Informes ===== */
function cargarExcel() {
  if (window.ExcelJS) return Promise.resolve()
  return new Promise((ok, mal) => {
    const s = document.createElement('script')
    s.src = 'excel.js'; s.onload = ok; s.onerror = () => mal(new Error('No se pudo cargar el generador de Excel'))
    document.head.append(s)
  })
}
function estadisticas(v) {
  const n = v.filter(Number.isFinite)
  if (!n.length) return [null, null, null]
  return [Math.min(...n), Math.max(...n), +(n.reduce((a, b) => a + b, 0) / n.length).toFixed(1)]
}
async function generarExcel(mes) {
  const [filas] = await Promise.all([lecturasMes(mes), cargarExcel()])
  if (!filas.length) throw new Error('No hay lecturas en ese mes')
  const porAula = new Map()
  for (const f of filas) { if (!porAula.has(f.aula)) porAula.set(f.aula, []); porAula.get(f.aula).push(f) }
  const aulas = [...porAula.keys()].sort((a, b) => a.localeCompare(b, 'es'))
  const libro = new ExcelJS.Workbook()
  libro.creator = 'Clima de las aulas · IES Juan Antonio Castro'
  function hoja(nombre, titulos, anchos) {
    const h = libro.addWorksheet(nombre, { views: [{ state: 'frozen', ySplit: 1 }] })
    h.addRow(titulos)
    h.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
    h.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF153EE8' } }
    h.columns.forEach((c, i) => c.width = anchos[i] || 14)
    h.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: titulos.length } }
    return h
  }
  const res = hoja('Resumen', ['Aula', 'Lecturas', 'Mín. °C', 'Máx. °C', 'Media °C', 'Mín. HR %', 'Máx. HR %', 'Media HR %'], [10, 10])
  // Ranking en horario del centro (lunes a viernes, 8:30–22:00), de más fría a más cálida
  const enHorario = x => {
    const dia = x.reloj.getUTCDay(), min = x.reloj.getUTCHours() * 60 + x.reloj.getUTCMinutes()
    return dia >= 1 && dia <= 5 && min >= HORARIO.desde && min < HORARIO.hasta && Number.isFinite(x.temp)
  }
  const ranking = aulas.map(a => {
    const v = porAula.get(a).filter(enHorario).map(x => x.temp)
    if (!v.length) return null
    const media = v.reduce((s, x) => s + x, 0) / v.length
    const zona = (ultimoResumen.find(r => r.aula === a) || {}).zona || ''
    return { a, zona, media, min: Math.min(...v), max: Math.max(...v), n: v.length,
      confort: v.filter(x => x >= CONFORT.temp[0] && x <= CONFORT.temp[1]).length / v.length,
      frio: v.filter(x => x < CONFORT.temp[0]).length / v.length }
  }).filter(Boolean).sort((x, y) => x.media - y.media)
  const rk = hoja('Ranking horario', ['Puesto', 'Aula', 'Planta', 'Media °C', 'Mín. °C', 'Máx. °C', '% en confort (21–25 °C)', '% por debajo de 21 °C', 'Lecturas'], [8, 9, 34, 10, 10, 10, 22, 22, 10])
  ranking.forEach((r, i) => rk.addRow([i + 1, r.a, r.zona, +r.media.toFixed(1), r.min, r.max, r.confort, r.frio, r.n]))
  for (const c of [4, 5, 6]) rk.getColumn(c).numFmt = '0.0'
  for (const c of [7, 8]) rk.getColumn(c).numFmt = '0%'
  rk.addRow([])
  rk.addRow(['Solo lecturas en horario del centro: de lunes a viernes, de 8:30 a 22:00. Ordenadas de más fría a más cálida.'])
  for (const a of aulas) {
    const d = porAula.get(a)
    res.addRow([a, d.length, ...estadisticas(d.map(x => x.temp)), ...estadisticas(d.map(x => x.hr))])
    const h = hoja(a.replace(/[\\/*?:[\]]/g, '-'), ['Fecha y hora (Madrid)', 'Temperatura (°C)', 'Humedad (%)'], [20, 17, 14])
    for (const x of d) h.addRow([x.reloj, x.temp, x.hr])
    h.getColumn(1).numFmt = 'dd/mm/yyyy hh:mm'
    h.getColumn(2).numFmt = '0.0'
    h.getColumn(3).numFmt = '0.0'
  }
  for (const c of [3, 4, 5, 6, 7, 8]) res.getColumn(c).numFmt = '0.0'
  const blob = new Blob([await libro.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'Clima-JAC-' + mes + '.xlsx'
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}
function nombreMes(m) {
  const [a, mm] = m.split('-').map(Number)
  const t = new Date(a, mm - 1, 1).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })
  return t.charAt(0).toUpperCase() + t.slice(1)
}
async function informes(id) {
  vista.innerHTML = '<h1>Informe mensual</h1><div class="card"><p class="vacio">Cargando meses…</p></div>'
  const lista = await meses()
  if (id !== turno) return
  if (!lista.length) { vista.querySelector('.card').innerHTML = '<p class="vacio">Todavía no hay meses con datos.</p>'; return }
  vista.querySelector('.card').innerHTML = '<label for="mes">Mes</label> <select id="mes">' +
    lista.map((m, i) => '<option value="' + esc(m.mes) + '">' + nombreMes(m.mes) + (m.archivado ? '' : i === 0 ? ' (en curso)' : '') + '</option>').join('') + '</select>' +
    '<p class="sub">El Excel trae una hoja de resumen, un ranking de aulas en horario del centro (de la más fría a la más cálida) y una hoja por aula. El CSV reúne todas las aulas en una tabla y se abre con Excel.</p>' +
    '<button type="button" class="btn" id="xlsx">↓ Descargar Excel</button><a class="btn sec" id="csv" href="#" download>↓ Descargar CSV</a><p role="status" class="sub"></p>'
  const sel = vista.querySelector('#mes'), csv = vista.querySelector('#csv'), estado = vista.querySelector('[role=status]')
  const enlazar = () => { csv.href = enlaceCSV(sel.value); csv.download = 'Clima-JAC-' + sel.value + '.csv' }
  sel.onchange = enlazar; enlazar()
  vista.querySelector('#xlsx').onclick = async e => {
    const b = e.currentTarget
    b.disabled = true; estado.textContent = 'Preparando el Excel…'
    try { await generarExcel(sel.value); estado.textContent = 'Excel descargado.' }
    catch (err) { estado.textContent = 'No se pudo generar el Excel: ' + err.message }
    finally { b.disabled = false }
  }
}

function info() {
  setTimeout(() => vista.querySelectorAll('[data-tema]').forEach(b => b.onclick = () => {
    ponerTema(b.dataset.tema)
    vista.querySelectorAll('[data-tema]').forEach(o => { o.classList.toggle('active', o === b); o.setAttribute('aria-pressed', o === b) })
  }))
  vista.innerHTML = '<h1>Acerca de</h1><div class="card"><p><strong>Clima de las aulas</strong> · IES Juan Antonio Castro</p><p class="sub">Versión ' + VERSION + '</p>' +
    '<h2>Apariencia</h2><div class="tema" role="group" aria-label="Apariencia">' + [['auto', 'Automática'], ['claro', 'Clara'], ['oscuro', 'Oscura']].map(([v, t]) => {
      const actual = document.documentElement.dataset.tema || 'auto'
      return '<button type="button" data-tema="' + v + '" class="' + (v === actual ? 'active' : '') + '" aria-pressed="' + (v === actual) + '">' + t + '</button>'
    }).join('') + '</div><p class="sub">Automática sigue el modo claro u oscuro del dispositivo.</p>' +
    '<p>Cada aula tiene una estación con un ESP32 y un sensor DHT22 que envía la temperatura y la humedad cada 15 minutos. Las horas se muestran en horario de Madrid.</p>' +
    '<p><span class="dot" style="background:var(--ok)"></span>Al día: última lectura hace ' + MIN_AL_DIA + ' min o menos.<br>' +
    '<span class="dot" style="background:var(--warn)"></span>Retraso: entre ' + MIN_AL_DIA + ' y ' + MIN_SIN_SENAL + ' min.<br>' +
    '<span class="dot" style="background:var(--bad)"></span>Sin señal: más de ' + MIN_SIN_SENAL + ' min.</p>' +
    '<p><strong>Tendencia</strong>: la flecha junto a la temperatura indica si está subiendo (↑), bajando (↓) o estable (→). Se calcula con todas las lecturas de las últimas 2 horas; se considera estable si cambia menos de 0,15 °C por hora.</p>' +
    '<p><strong>Horario del centro</strong>: al marcar «Mostrar confort y horario del centro», las gráficas sombrean de 8:30 a 22:00 de lunes a viernes.</p>' +
    '<p><strong>Encendido de la calefacción</strong> (en la ficha de cada aula): hora a la que la temperatura empezó a subir hoy (al menos 0,4 °C en 75 min) y cuándo llegó a 21 °C.</p>' +
    '<p><strong>Avisos</strong> (en la pantalla de aulas): sensor que envía valores imposibles (revisar), aula sin señal, frío por debajo de ' + AVISO.frio + ' °C, calor por encima de ' + AVISO.calor + ' °C, aire seco por debajo del ' + AVISO.seco + ' % o humedad por encima del ' + AVISO.humedo + ' %, según la última lectura.</p>' +
    '<p><strong>Mapa de calor</strong> (en Comparar): medias horarias de todas las aulas, agrupadas por planta. En temperatura, el azul es más frío y el naranja más cálido que 23 °C.</p>' +
    '<p>En 1 semana y 1 mes las gráficas muestran medias horarias. El rango orientativo de confort (21–25 °C y 40–60 % de humedad) resume las referencias del RITE; no es un límite legal.</p>' +
    '<p class="sub">Excel generado con ExcelJS (licencia MIT).</p></div>'
}

/* ===== Compartir un aula ===== */
async function compartir(aula, boton) {
  const url = location.origin + location.pathname + '#aula/' + encodeURIComponent(aula)
  const datos = { title: 'Aula ' + aula + ' · Clima de las aulas', text: 'Temperatura y humedad del aula ' + aula, url }
  try {
    if (navigator.share) { await navigator.share(datos); return }
    await navigator.clipboard.writeText(url)
    boton.textContent = 'Enlace copiado'
    setTimeout(() => { boton.textContent = 'Compartir' }, 2500)
  } catch (e) {
    if (e && e.name === 'AbortError') return
    prompt('Copia el enlace del aula:', url)
  }
}

/* ===== Instalar la app ===== */
const instalada = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
const esIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
let avisoInstalar = null
const botonInstalar = document.querySelector('#instalar')
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault()
  avisoInstalar = e
  botonInstalar.hidden = instalada()
})
botonInstalar.onclick = async () => {
  if (!avisoInstalar) return
  avisoInstalar.prompt()
  await avisoInstalar.userChoice
  avisoInstalar = null
  botonInstalar.hidden = true
}
window.addEventListener('appinstalled', () => { botonInstalar.hidden = true })
function consejoInstalar() {
  let visto = false
  try { visto = localStorage.getItem('climajac-consejo-ios') === '1' } catch {}
  if (!esIOS || instalada() || visto) return ''
  return '<div class="consejo" role="note"><span>📲 Para instalar la app: pulsa <b>Compartir</b> y luego <b>Añadir a pantalla de inicio</b>.</span><button type="button" aria-label="Cerrar este consejo">×</button></div>'
}
function enlazarConsejo() {
  const b = vista.querySelector('.consejo button')
  if (b) b.onclick = () => { try { localStorage.setItem('climajac-consejo-ios', '1') } catch {} ; b.parentElement.remove() }
}

/* ===== Navegación ===== */
async function mostrar() {
  const id = ++turno
  redibujar = null
  let ruta = 'inicio'
  try { ruta = decodeURIComponent(location.hash.slice(1)) || 'inicio' } catch {}
  const seccion = ruta.startsWith('aula/') ? 'inicio' : ruta
  document.querySelectorAll('nav a').forEach(a => {
    const on = a.hash === '#' + seccion
    a.classList.toggle('on', on)
    on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')
  })
  vista.classList.add('cargando')
  try {
    if (ruta === 'inicio') await inicio(id)
    else if (ruta === 'comparar') await comparar(id)
    else if (ruta === 'informes') await informes(id)
    else if (ruta === 'info') info()
    else if (ruta.startsWith('aula/') && /^[0-9A-Za-z-]{1,20}$/.test(ruta.slice(5))) await detalle(id, ruta.slice(5))
    else { location.hash = '#inicio'; return }
  } catch (e) {
    if (id === turno) {
      mostrarAviso('No se pudieron cargar los datos (' + e.message + '). Comprueba la conexión.', true)
      if (!vista.innerHTML.trim()) vista.innerHTML = '<p class="vacio">Sin datos.</p>'
    }
  } finally {
    if (id === turno) vista.classList.remove('cargando')
  }
}

window.onhashchange = () => { mostrar(); scrollTo(0, 0) }
document.querySelector('#refresh').onclick = () => mostrar()
let tamaño = 0
window.addEventListener('resize', () => { clearTimeout(tamaño); tamaño = setTimeout(() => redibujar && redibujar(), 150) })
setInterval(() => {
  const r = location.hash.slice(1) || 'inicio'
  const ocupado = document.activeElement && document.activeElement.matches('input[type=search]') ||
    !!vista.querySelector('details:not(.avisos)[open]')
  if (document.visibilityState === 'visible' && !['informes', 'info'].includes(r) && !ocupado) mostrar()
}, REFRESCO_MS)
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (location.hash.slice(1) || 'inicio') === 'inicio') mostrar() })
mostrar()

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  // Solo se recarga cuando una versión nueva sustituye a otra (no en la primera visita).
  const habia = !!navigator.serviceWorker.controller
  navigator.serviceWorker.register('./sw.js')
  let recargado = false
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (habia && !recargado) { recargado = true; location.reload() } })
}
