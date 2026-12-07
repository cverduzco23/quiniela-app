import { esLigaESPN, marcadorDeEvento, normalizarEquipo, unirEventos } from './espn.js'

const RONDAS = [
  [64, /round of 64|treintaidosavos/],
  [32, /round of 32|dieciseisavos/],
  [16, /round of 16|octavos/],
  [8, /quarter\s*finals?|cuartos/],
  [4, /semi\s*finals?|semis/],
  [2, /\bfinals?\b/],
]
const ETIQUETAS = {
  64: 'Ronda de 64', 32: 'Dieciseisavos de final', 16: 'Octavos de final',
  8: 'Cuartos de final', 4: 'Semifinal',
}

function fase(evento) {
  const competencia = evento?.competitions?.[0]
  return [evento?.season?.slug, competencia?.series?.title, competencia?.altGameNote]
    .filter(Boolean).join(' ')
}

export function rondaEliminatoria(texto) {
  const fase = normalizarEquipo(texto).replace(/[-_]+/g, ' ')
  if (/third place|3rd place|tercer lugar|qualif|qualification|clasificatoria/.test(fase) &&
    !/round of \d+|quarter\s*final|semi\s*final/.test(fase)) return null
  return RONDAS.find(([, patron]) => patron.test(fase))?.[0] ?? null
}

const mesESPN = (fecha, offset) => {
  const mes = new Date(Date.UTC(Number(fecha.slice(0, 4)), Number(fecha.slice(5, 7)) - 1 - offset, 1))
  return mes.toISOString().slice(0, 7).replace('-', '')
}

export async function consultarCalendarioForma(partido, cargarMes) {
  if (!esLigaESPN(partido.ligaId) || !/^\d{4}-(0[1-9]|1[0-2])/.test(partido.hora ?? '')) return []
  const meses = [0, 1, 2].map(offset => mesESPN(partido.hora, offset))
  const calendarios = await Promise.all(meses.map(mes => cargarMes(partido.ligaId, mes)))
  return unirEventos(calendarios)
}

export async function consultarFormaEquipos(partido, cargarMes, ahora = Date.now()) {
  return armarFormaEquipos(partido, await consultarCalendarioForma(partido, cargarMes), ahora)
}

export function cargarMesFormaEquipos(cache, ligaId, mes, fetchImpl = fetch) {
  const clave = `${ligaId}:${mes}`
  const previa = cache.get(clave)
  if (previa && Date.now() < previa.vence) return previa.promesa
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${ligaId}/scoreboard?dates=${mes}&limit=1000`
  const promesa = fetchImpl(url, { signal: AbortSignal.timeout(10000) })
    .then(async respuesta => {
      if (!respuesta.ok) throw new Error(`ESPN ${respuesta.status}`)
      const datos = await respuesta.json()
      return datos.events ?? []
    })
    .catch(error => {
      if (cache.get(clave)?.promesa === promesa) cache.delete(clave)
      throw error
    })
  cache.set(clave, { promesa, vence: Date.now() + 5 * 60 * 1000 })
  return promesa
}

const nombres = equipo => [equipo?.displayName, equipo?.shortDisplayName, equipo?.name]
  .map(normalizarEquipo).filter(Boolean)

function resultadoEquipo(evento, equipo) {
  const { home, away, live } = marcadorDeEvento(evento)
  const esLocal = equipo.id && home?.team?.id
    ? String(equipo.id) === String(home.team.id)
    : nombres(home?.team).includes(equipo.clave)
  const propio = esLocal ? home : away
  const rival = (esLocal ? away : home)?.team
  const coincide = equipo.id && propio?.team?.id
    ? String(equipo.id) === String(propio.team.id)
    : nombres(propio?.team).includes(equipo.clave)
  if (!coincide || !rival?.displayName || live.noFinal || live.cancelado ||
    String(live.local).trim() === '' || String(live.visitante).trim() === '') return null
  const goles = Number(esLocal ? live.local : live.visitante)
  const enContra = Number(esLocal ? live.visitante : live.local)
  if (!Number.isFinite(goles) || !Number.isFinite(enContra)) return null
  return {
    id: evento.id, fecha: evento.date, rival: rival.displayName, rivalId: rival.id ?? normalizarEquipo(rival.displayName),
    esLocal, goles, enContra,
    penales: live.localPen != null && live.visitantePen != null
      ? [esLocal ? live.localPen : live.visitantePen, esLocal ? live.visitantePen : live.localPen] : null,
    idaVuelta: evento.competitions?.[0]?.series?.totalCompetitions === 2,
    juego: evento.competitions?.[0]?.leg?.value,
  }
}

function partidosPrevios(eventos, partido, actual, ahora) {
  const fechaPartido = new Date(actual?.date ?? partido.hora).getTime()
  const antesDe = Number.isFinite(fechaPartido) ? Math.min(ahora, fechaPartido) : ahora
  return eventos.filter(e =>
    e !== actual && e.status?.type?.completed === true && new Date(e.date).getTime() < antesDe
  ).sort((a, b) => new Date(b.date) - new Date(a.date))
}

export function ultimosCincoPorEquipo(equipos, partido, eventos, ahora = Date.now()) {
  const actual = partido.espnId == null ? null : eventos.find(e => String(e.id) === String(partido.espnId))
  const finalizados = partidosPrevios(eventos, partido, actual, ahora)
  return new Map(equipos.map(equipo => {
    const identidad = { id: equipo.id, clave: normalizarEquipo(equipo.nombre) }
    const resultados = finalizados.map(e => resultadoEquipo(e, identidad)).filter(Boolean).slice(0, 5)
    return [equipo.id ?? equipo.nombre, resultados]
  }))
}

export function armarFormaEquipos(partido, eventos, ahora = Date.now()) {
  const actual = partido.espnId == null ? null : eventos.find(e => String(e.id) === String(partido.espnId))
  const faseActual = fase(actual) || partido.faseESPN || ''
  const ronda = rondaEliminatoria(faseActual)
  const faseLiga = normalizarEquipo(faseActual).match(/\b(apertura|clausura)\b/)?.[0]
  const finalizados = partidosPrevios(eventos, partido, actual, ahora)
  const crucesAnteriores = ronda == null ? [] : finalizados.filter(e =>
    rondaEliminatoria(fase(e)) === ronda * 2 &&
    (actual?.season?.year == null || e.season?.year === actual.season.year) &&
    (!faseLiga || normalizarEquipo(fase(e)).includes(faseLiga))
  )

  const equipos = [
    { nombre: partido.local, escudo: partido.escudoLocal, lado: 'home' },
    { nombre: partido.visitante, escudo: partido.escudoVisitante, lado: 'away' },
  ].map(equipo => {
    const id = actual?.competitions?.[0]?.competitors?.find(c => c.homeAway === equipo.lado)?.team?.id
    const identidad = { id, clave: normalizarEquipo(equipo.nombre) }
    const faseAnterior = crucesAnteriores.map(e => resultadoEquipo(e, identidad)).filter(Boolean)
    if (faseAnterior.length) {
      const rival = faseAnterior[0].rivalId
      const resultados = faseAnterior.filter(r => r.rivalId === rival).slice(0, 2).reverse()
      const [ida, vuelta] = resultados
      const global = ida?.juego === 1 && vuelta?.juego === 2
        ? [ida.goles + vuelta.goles, ida.enContra + vuelta.enContra] : null
      return { ...equipo, resultados, global, etiqueta: ETIQUETAS[ronda * 2] }
    }
    const resultados = finalizados.map(e => resultadoEquipo(e, identidad)).filter(Boolean).slice(0, 3)
    return { ...equipo, resultados, global: null, etiqueta: 'Últimos 3 partidos' }
  })
  return { ronda, equipos }
}
