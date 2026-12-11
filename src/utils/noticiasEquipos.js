import { esLigaESPN, normalizarEquipo } from './espn'

export const VENTANA_NOTICIAS_MS = 72 * 60 * 60 * 1000
export const RENOVACION_NOTICIAS_MS = 60 * 60 * 1000
const CACHE_NOTICIAS_MS = 15 * 60 * 1000
const cacheNoticias = new Map()
const DISPONIBILIDAD = /\b(lesion\w*|bajas?|desgarro\w*|fractura\w*|esguince\w*|suspendid\w*|sancion\w*|ausencia\w*|no jugara|no estara|se pierde|regresa|reaparece|recupera\w*)\b/
const ESPECULACION = /\b(podria\w*|posible\w*|rumor\w*|seria baja|en duda|duda para)\b/

function textoPlano(valor) {
  return String(valor ?? '').replace(/<[^>]*>/g, '').replace(/&(?:amp|quot|apos|lt|gt|nbsp|#\d+|#x[\da-f]+);/gi, entidad => {
    const nombre = entidad.slice(1, -1).toLowerCase()
    const conocido = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' }[nombre]
    if (conocido) return conocido
    const numero = nombre.startsWith('#x') ? parseInt(nombre.slice(2), 16) : Number(nombre.slice(1))
    return numero > 0 && numero <= 0x10ffff ? String.fromCodePoint(numero) : ''
  }).replace(/\s+/g, ' ').trim()
}

function urlNoticia(valor) {
  try {
    const url = new URL(valor)
    if (url.protocol !== 'https:' || url.username || url.password ||
      !/^(?:www\.)?espn\.(?:com(?:\.(?:mx|ar|co|uy|pe|ve|ec))?|es|cl)$/.test(url.hostname) ||
      !/\/(?:nota|story)\//.test(url.pathname)) return null
    url.hash = ''
    for (const clave of [...url.searchParams.keys()]) {
      if (clave.startsWith('utm_')) url.searchParams.delete(clave)
    }
    return url.href
  } catch { return null }
}

function identidadesEquipos(partido, eventos) {
  const nombres = equipo => [equipo?.displayName, equipo?.shortDisplayName, equipo?.name]
    .map(normalizarEquipo).filter(Boolean)
  return [partido.local, partido.visitante].map(nombre => {
    const clave = normalizarEquipo(nombre)
    const equipos = eventos.flatMap(e => e.competitions?.[0]?.competitors ?? [])
      .map(c => c.team).filter(e => nombres(e).includes(clave))
    return {
      nombre, ids: new Set(equipos.map(e => String(e.id ?? '')).filter(Boolean)),
      nombres: new Set([clave, ...equipos.flatMap(nombres)]),
    }
  })
}

// Los titulares se citan como reportes de ESPN. No se infiere una baja para
// el próximo partido ni se transforma un rumor en una confirmación.
export function seleccionarNoticiasEquipos(partido, articulos, {
  ahora = new Date(), eventos = [], maxPalabras = Infinity, maximo = 2,
} = {}) {
  if (!esLigaESPN(partido?.ligaId) || !Array.isArray(articulos)) return []
  const equipos = identidadesEquipos(partido, eventos)
  const vistos = new Set()
  const ordenadas = articulos.filter(a => a && typeof a === 'object')
    .sort((a, b) => new Date(b.published) - new Date(a.published))
  const candidatas = ordenadas.flatMap(articulo => {
    const publicada = new Date(articulo.published).getTime()
    const titulo = textoPlano(articulo.headline)
    const url = urlNoticia(articulo.links?.web?.href)
    if (!Number.isFinite(publicada) || publicada > ahora.getTime() ||
      ahora.getTime() - publicada > VENTANA_NOTICIAS_MS ||
      !url || titulo.length < 12 || titulo.length > 220 ||
      titulo.split(/\s+/).length > maxPalabras || /[¿?]/.test(titulo)) return []
    const categorias = Array.isArray(articulo.categories)
      ? articulo.categories.filter(c => c && typeof c === 'object') : []
    const ligaCoincide = categorias.some(c => {
      if (c.type !== 'league') return false
      const href = c.league?.links?.web?.leagues?.href ?? c.league?.links?.mobile?.leagues?.href ?? ''
      return href.match(/\/(?:nombre|name)\/([^/?#]+)/)?.[1] === partido.ligaId
    })
    const delEvento = partido.espnId && categorias.some(c =>
      c.type === 'event' && String(c.eventId ?? c.event?.id) === String(partido.espnId))
    const relacionados = equipos.filter(equipo => delEvento || categorias.some(c => {
      if (c.type !== 'team' || (c.sportId != null && Number(c.sportId) !== 600)) return false
      const id = String(c.teamId ?? c.team?.id ?? '')
      // Un ID distinto nunca se sustituye por el nombre (p. ej., femenil).
      if (id && equipo.ids.size) return equipo.ids.has(id)
      // Sin IDs verificados, el nombre necesita además la misma competencia.
      if (!equipo.ids.size && !ligaCoincide) return false
      return [c.description, c.team?.description, c.team?.shortDisplayName]
        .map(normalizarEquipo).filter(Boolean).some(n => equipo.nombres.has(n))
    })).map(e => e.nombre)
    if (!relacionados.length) return []
    const titularNormalizado = normalizarEquipo(titulo)
    if (vistos.has(url) || vistos.has(titularNormalizado)) return []
    vistos.add(url)
    vistos.add(titularNormalizado)
    const disponibilidad = DISPONIBILIDAD.test(titularNormalizado)
    if (disponibilidad && ESPECULACION.test(titularNormalizado)) return []
    return [{
      id: String(articulo.id ?? url), titulo, url, publicada: new Date(publicada).toISOString(),
      equipos: relacionados, prioridad: disponibilidad ? 2 : 0,
    }]
  }).sort((a, b) => b.prioridad - a.prioridad || new Date(b.publicada) - new Date(a.publicada))
  if (!candidatas.length) return []
  const primera = candidatas[0]
  if (maximo === 1) return [primera]
  const segunda = candidatas.slice(1).find(n => n.equipos.some(e => !primera.equipos.includes(e))) ?? candidatas[1]
  return segunda ? [primera, segunda] : [primera]
}

export async function consultarNoticiasESPN(ligaId, {
  ahora = new Date(), fetchImpl = fetch, refrescar = false, cache = cacheNoticias,
} = {}) {
  if (!esLigaESPN(ligaId)) return []
  const previa = cache.get(ligaId)
  if (!refrescar && previa && ahora.getTime() < previa.vence) return previa.promesa
  const promesa = fetchImpl(
    `https://site.api.espn.com/apis/site/v2/sports/soccer/${ligaId}/news?limit=100&lang=es&region=mx`,
    { signal: AbortSignal.timeout(8000) },
  ).then(async respuesta => {
    if (!respuesta.ok) throw new Error(`ESPN ${respuesta.status}`)
    const datos = await respuesta.json()
    if (!Array.isArray(datos.articles)) throw new Error('Noticias no disponibles')
    return datos.articles
  }).catch(error => {
    if (cache.get(ligaId)?.promesa === promesa) cache.delete(ligaId)
    throw error
  })
  cache.set(ligaId, { promesa, vence: ahora.getTime() + CACHE_NOTICIAS_MS })
  return promesa
}
