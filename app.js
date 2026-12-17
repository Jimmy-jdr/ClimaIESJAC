'use strict'
const VERSION = '0.2.0'
const ZONA = 'Europe/Madrid'

/* ===== Ajustes ===== */
const MIN_AL_DIA = 25        // hasta aquí, la lectura está al día (las placas envían cada 15 min)
const MIN_SIN_SENAL = 40     // a partir de aquí, "sin señal"; entre medias, "retraso"
const REFRESCO_MS = 5 * 60 * 1000
const CONFORT = { temp: [21, 25], hr: [40, 60] }
const PERIODOS = { 6: '6 h', 24: '24 h', 48: '48 h', 168: '1 sem', 720: '1 mes' }
const COLORES = ['#155bea', '#e56313', '#009674', '#ad50d0', '#bb3265', '#947217']
const MAX_COMPARAR = 6

/* ===== Formatos en horario de Madrid ===== */
const fmt = opts => new Intl.DateTimeFormat('es-ES', { timeZone: ZONA, ...opts }).format
const hora = fmt({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const fecha = fmt({ day: '2-digit', month: '2-digit', year: 'numeric' })
const diaCorto = fmt({ weekday: 'short', day: '2-digit', month: '2-digit' })
const partes = new Intl.DateTimeFormat('en-GB', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
function madrid(ms) {
  const o = {}
  for (const p of partes.formatToParts(ms)) o[p.type] = +p.value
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
let seleccion = new Set()
try { seleccion = new Set(JSON.parse(localStorage.getItem('climajac-comparar')) || []) } catch {}
let ultimoResumen = []
let redibujar = null
let turno = 0
const vista = document.querySelector('#vista')
const aviso = document.querySelector('#aviso')

function situacion(a) {
  if (!a.ultima) return { n: 3, texto: 'Sin datos', color: 'var(--muted)' }
  const edad = (Date.now() - a.ultima) / 60000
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
  if (r.copia) mostrarAviso('Sin conexión con el servidor. Se muestran los datos guardados de las ' + hora(r.copia) + ' del ' + fecha(r.copia) + '.', true)
  else mostrarAviso('')
  return r.datos
}

/* ===== Inicio: lista de aulas ===== */
async function inicio(id) {
  const aulas = await obtenerResumen()
  if (id !== turno) return
  const lista = aulas.map(a => ({ ...a, s: situacion(a) }))
  const alDia = lista.filter(a => a.s.n === 0).length
  vista.innerHTML = '<h1>Aulas</h1><p class="sub">' + alDia + ' de ' + lista.length + ' al día · Consulta ' + hora(Date.now()) + '</p>' +
    '<div class="row"><input type="search" placeholder="Buscar aula" aria-label="Buscar aula"><select aria-label="Ordenar"><option value="aula">Por aula</option><option value="temp">Más calor</option><option value="frio">Más frío</option><option value="hr">Más humedad</option></select></div>' +
    '<div class="card list"></div><a class="btn" href="#informes">↓ Informe mensual</a>'
  const caja = vista.querySelector('.list')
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
    caja.innerHTML = '<div class="entry cab-lista"><span>Aula</span><span>Temp.</span><span>Humedad</span><span>Lectura</span></div>' +
      (visibles.length ? visibles.map(a => {
        const sinDato = a.s.n >= 2
        return '<a class="entry" href="#aula/' + encodeURIComponent(a.aula) + '"><span class="aula"><i class="dot" style="background:' + a.s.color + '" aria-hidden="true"></i>' + esc(a.aula) + '</span>' +
          '<strong>' + (sinDato ? '—' : num(a.temp) + ' °C') + '</strong><span>' + (sinDato ? '—' : num(a.hr, 0) + ' %') + '</span>' +
          '<small>' + (a.s.texto ? a.s.texto + ' ' : '') + (a.ultima ? hora(a.ultima) : '') + '</small><span aria-hidden="true">›</span></a>'
      }).join('') : '<p class="vacio">' + (lista.length ? 'Ninguna aula coincide con la búsqueda.' : 'Todavía no hay aulas activas.') + '</p>')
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

/* ===== Detalle de un aula y comparativa ===== */
function controlesPeriodo() {
  return '<div class="period" role="group" aria-label="Periodo">' + Object.entries(PERIODOS).map(([p, t]) =>
    '<button type="button" data-p="' + p + '" class="' + (+p === periodo ? 'active' : '') + '" aria-pressed="' + (+p === periodo) + '">' + t + '</button>').join('') + '</div>' +
    '<label><input id="confort" type="checkbox" ' + (confort ? 'checked' : '') + '> Mostrar rango orientativo de confort</label>' +
    (periodo > 72 ? '<p class="sub">Medias horarias calculadas en el servidor.</p>' : '')
}
function enlazarControles(id) {
  vista.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { periodo = +b.dataset.p; mostrar() })
  vista.querySelector('#confort').onchange = e => { confort = e.target.checked; redibujar && redibujar() }
}

async function detalle(id, aula) {
  const hasta = Date.now(), desde = hasta - periodo * 3600e3
  const [s] = await Promise.all([serie(aula, periodo), ultimoResumen.length ? null : obtenerResumen()])
  if (id !== turno) return
  const info = ultimoResumen.find(a => a.aula === aula)
  const est = info ? situacion(info) : { n: 3, texto: 'Sin datos' }
  const actual = info && est.n < 2 ? info : null
  vista.innerHTML = '<a href="#inicio">‹ Aulas</a><h1>Aula ' + esc(aula) + '</h1>' +
    '<p class="sub">' + (info && info.ultima ? 'Última lectura · ' + fecha(info.ultima) + ' ' + hora(info.ultima) + ' (' + hace(Date.now() - info.ultima) + ')' + (est.texto ? ' · ' + est.texto : '') : 'Sin lecturas todavía') + '</p>' +
    '<div class="pair"><div class="card">Temperatura<b>' + (actual ? num(actual.temp) + ' °C' : '—') + '</b></div><div class="card">Humedad<b>' + (actual ? num(actual.hr, 0) + ' %' : '—') + '</b></div></div>' +
    controlesPeriodo() + '<div class="charts"></div>' +
    '<details><summary>Ver los datos en tabla</summary><div class="scroll"></div></details>'
  enlazarControles(id)
  s.color = null; s.puntos = s.datos
  redibujar = () => {
    vista.querySelector('.charts').replaceChildren()
    graficas({ temp: [{ ...s, color: '#eb6417' }], hr: [{ ...s, color: '#2783ee' }] }, desde, hasta, s.agregado)
  }
  redibujar()
  const filas = s.datos.slice(-400).reverse()
  vista.querySelector('.scroll').innerHTML = filas.length
    ? '<table><thead><tr><th>' + (s.agregado ? 'Hora (media horaria)' : 'Fecha y hora') + '</th><th>°C</th><th>HR %</th></tr></thead><tbody>' +
      filas.map(d => '<tr><td>' + fecha(d.t) + ' ' + hora(d.t) + '</td><td>' + num(d.temp) + '</td><td>' + num(d.hr, 0) + '</td></tr>').join('') + '</tbody></table>'
    : '<p class="vacio">Sin lecturas en este periodo.</p>'
}

async function comparar(id) {
  const aulas = await obtenerResumen()
  if (id !== turno) return
  const nombres = aulas.map(a => a.aula).sort((a, b) => a.localeCompare(b, 'es'))
  seleccion = new Set([...seleccion].filter(a => nombres.includes(a)))
  if (!seleccion.size) nombres.slice(0, 2).forEach(a => seleccion.add(a))
  const elegidas = nombres.filter(a => seleccion.has(a))
  const hasta = Date.now(), desde = hasta - periodo * 3600e3
  vista.innerHTML = '<h1>Comparar aulas</h1><p class="sub">Elige hasta ' + MAX_COMPARAR + ' aulas.</p><div class="legend">' +
    nombres.map(a => '<label><input type="checkbox" value="' + esc(a) + '" ' + (seleccion.has(a) ? 'checked' : '') + '> ' + esc(a) + '</label>').join('') + '</div>' +
    controlesPeriodo() + '<div class="charts"><p class="vacio">Cargando…</p></div>'
  enlazarControles(id)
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
    '<p class="sub">El Excel trae una hoja de resumen y una hoja por aula. El CSV reúne todas las aulas en una tabla y se abre con Excel.</p>' +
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
  vista.innerHTML = '<h1>Acerca de</h1><div class="card"><p><strong>Clima de las aulas</strong> · IES Juan Antonio Castro</p><p class="sub">Versión ' + VERSION + '</p>' +
    '<p>Cada aula tiene una estación con un ESP32 y un sensor DHT22 que envía la temperatura y la humedad cada 15 minutos. Las horas se muestran en horario de Madrid.</p>' +
    '<p><span class="dot" style="background:var(--ok)"></span>Al día: última lectura hace ' + MIN_AL_DIA + ' min o menos.<br>' +
    '<span class="dot" style="background:var(--warn)"></span>Retraso: entre ' + MIN_AL_DIA + ' y ' + MIN_SIN_SENAL + ' min.<br>' +
    '<span class="dot" style="background:var(--bad)"></span>Sin señal: más de ' + MIN_SIN_SENAL + ' min.</p>' +
    '<p>En 1 semana y 1 mes las gráficas muestran medias horarias. El rango orientativo de confort (21–25 °C y 40–60 % de humedad) resume las referencias del RITE; no es un límite legal.</p>' +
    '<p class="sub">Excel generado con ExcelJS (licencia MIT).</p></div>'
}

/* ===== Navegación ===== */
async function mostrar() {
  const id = ++turno
  redibujar = null
  const ruta = decodeURIComponent(location.hash.slice(1)) || 'inicio'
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
  if (document.visibilityState === 'visible' && !['informes', 'info'].includes(r)) mostrar()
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
