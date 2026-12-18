// Conexión con Supabase. Solo lectura: no lleva ninguna clave.
// Las fechas se devuelven como instantes en milisegundos (UTC).
const API = 'https://pzrsyovmbacuufufbhct.supabase.co/functions/v1/dynamic-processor'
const API_EXPORTAR = 'https://pzrsyovmbacuufufbhct.supabase.co/functions/v1/exportar'
const GUARDADO = 'climajac-resumen'

async function pedirJSON(url) {
  const r = await fetch(url, { cache: 'no-store' })
  if (!r.ok) throw new Error('El servidor respondió ' + r.status)
  return r.json()
}

// Última lectura de cada aula activa. Si no hay conexión, devuelve la última copia guardada.
async function resumen() {
  try {
    const filas = await pedirJSON(API + '?accion=resumen')
    const datos = filas.map(f => ({
      aula: f.aula,
      zona: f.zona || null,
      ultima: f.ultima_lectura ? Date.parse(f.ultima_lectura) : null,
      t: f.fecha ? Date.parse(f.fecha) : null,
      temp: f.temperatura,
      temp1h: f.temperatura_1h ?? null,
      pend: f.tendencia ?? null,   // °C por hora (últimas 2 h)
      rechazos: f.rechazos_24h ?? 0, // lecturas fuera de rango en las últimas 24 h
      hr: f.humedad,
    }))
    try { localStorage.setItem(GUARDADO, JSON.stringify({ cuando: Date.now(), datos })) } catch {}
    return { datos, copia: null }
  } catch (e) {
    let guardado = null
    try { guardado = JSON.parse(localStorage.getItem(GUARDADO)) } catch {}
    if (guardado) return { datos: guardado.datos, copia: guardado.cuando, error: e.message }
    throw e
  }
}

// Lecturas de un aula. Hasta 72 h, lecturas individuales; más, medias horarias calculadas en el servidor.
async function serie(aula, horas) {
  const r = await pedirJSON(API + '?' + new URLSearchParams({ aula, horas }))
  return {
    aula,
    agregado: !!r.agregado,
    datos: (r.lecturas || []).map(l => ({ t: Date.parse(l.fecha), temp: l.temperatura, hr: l.humedad }))
      .filter(d => Number.isFinite(d.t)),
  }
}

// Medias horarias de todas las aulas activas: { aula: [{ t, temp, hr }, ...] }
async function mapaCalor(horas) {
  const r = await pedirJSON(API + '?' + new URLSearchParams({ accion: 'mapa', horas }))
  const salida = {}
  for (const [aula, filas] of Object.entries(r || {})) salida[aula] = filas.map(([t, temp, hr]) => ({ t, temp, hr }))
  return salida
}

// Meses con datos: [{ mes: 'AAAA-MM', archivado: true/false }], el más reciente primero.
function meses() {
  return pedirJSON(API_EXPORTAR + '?accion=meses')
}

function enlaceCSV(mes) {
  return API_EXPORTAR + '?mes=' + encodeURIComponent(mes)
}

// Lecturas de un mes entero, todas las aulas, desde el CSV del servidor.
async function lecturasMes(mes) {
  const r = await fetch(enlaceCSV(mes), { cache: 'no-store' })
  if (!r.ok) throw new Error('El servidor respondió ' + r.status)
  const texto = (await r.text()).replace(/^\uFEFF/, '')
  const lineas = texto.split(/\r?\n/).filter(Boolean)
  const filas = []
  for (const linea of lineas.slice(1)) {
    const [aula, fecha, hora, temp, hr] = linea.split(';')
    const [d, m, a] = (fecha || '').split('/').map(Number)
    const [h, mi] = (hora || '').split(':').map(Number)
    if (!aula || !a) continue
    filas.push({
      aula, fecha, hora,
      // Fecha "de reloj" de Madrid guardada como UTC para que Excel muestre la misma hora.
      reloj: new Date(Date.UTC(a, m - 1, d, h, mi)),
      temp: temp === '' ? null : Number(temp.replace(',', '.')),
      hr: hr === '' ? null : Number(hr.replace(',', '.')),
    })
  }
  return filas
}
