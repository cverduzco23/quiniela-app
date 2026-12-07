import { RONDAS_SORTEO, RONDA_SORTEO_DEFAULT } from '../../functions/rondasSorteo.js'
import { formatearMXN } from './premios.js'
import { cargarMesFormaEquipos, rondaEliminatoria } from './formaEquipos.js'
import { esLigaESPN, unirEventos } from './espn.js'

export function nombreRondaSorteo(ronda) {
  return RONDAS_SORTEO.find(opcion => opcion.cupos === ronda)?.nombre ?? RONDAS_SORTEO[0].nombre
}

const mesMexico = new Intl.DateTimeFormat('es-MX', {
  year: 'numeric', month: '2-digit', timeZone: 'America/Mexico_City',
})

export function mesSorteo(fecha) {
  const partes = mesMexico.formatToParts(new Date(fecha))
  return `${partes.find(p => p.type === 'year').value}-${partes.find(p => p.type === 'month').value}`
}

function mesesCercanos(mes, offsets) {
  const [ano, numero] = mes.split('-').map(Number)
  return offsets.map(offset => new Date(Date.UTC(ano, numero - 1 + offset, 1))
    .toISOString().slice(0, 7).replace('-', ''))
}

function faseEvento(evento) {
  const comp = evento.competitions?.[0]
  return [evento.season?.slug, comp?.series?.title, comp?.altGameNote].filter(Boolean).join(' ')
}

function equiposEvento(evento) {
  return (evento.competitions?.[0]?.competitors ?? []).flatMap(({ team, isTBD }) => {
    const nombre = team?.displayName
    if (isTBD || team?.isTBD || !nombre || /\b(tbd|to be determined|winner of|loser of|ganador de)\b/i.test(nombre)) return []
    return team?.id ? [{ id: String(team.id), nombre, escudo: team.logo || team.logos?.[0]?.href || '' }] : []
  })
}

export function detectarRondaSorteo(eventos, ligaId, mes, ronda) {
  const ediciones = new Map()
  for (const evento of eventos) {
    if (!evento.date || evento.status?.type?.name === 'STATUS_CANCELED' ||
      !Number.isInteger(evento.season?.year) || rondaEliminatoria(faseEvento(evento)) !== ronda) continue
    const fase = evento.competitions?.[0]?.series?.title || evento.competitions?.[0]?.altGameNote || nombreRondaSorteo(ronda)
    const id = `${evento.season.year}:${evento.season.slug ?? fase}`
    const edicion = ediciones.get(id) ?? { ligaId, ronda, fase, edicion: evento.season.year, inicio: evento.date, cruces: new Map() }
    if (evento.date < edicion.inicio) edicion.inicio = evento.date
    ediciones.set(id, edicion)
    const equipos = equiposEvento(evento)
    if (equipos.length === 2 && equipos[0].id !== equipos[1].id) {
      edicion.cruces.set(equipos.map(equipo => equipo.id).sort().join(':'), equipos)
    }
  }

  return Array.from(ediciones.values()).flatMap(({ cruces, ...datos }) => {
    const equipos = [...new Map(Array.from(cruces.values()).flat().map(equipo => [equipo.id, equipo])).values()]
    if (cruces.size !== ronda / 2 || equipos.length !== ronda || mesSorteo(datos.inicio) !== mes) return []
    return [{ ...datos, equipos: equipos.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es-MX')) }]
  }).sort((a, b) => a.inicio.localeCompare(b.inicio))
}

export async function importarRondaSorteo(ligaId, mes, ronda) {
  if (!esLigaESPN(ligaId) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(mes) ||
    !RONDAS_SORTEO.some(opcion => opcion.cupos === ronda)) throw new Error('Elige una competencia, un mes y una ronda.')
  const cache = new Map()
  const calendarios = await Promise.all(mesesCercanos(mes, [-1, 0, 1])
    .map(fecha => cargarMesFormaEquipos(cache, ligaId, fecha)))
  return detectarRondaSorteo(unirEventos(calendarios), ligaId, mes, ronda)
}

export function detectarAvanceSorteo(torneo, eventos) {
  const ids = new Set(torneo.equipos.map(equipo => equipo.id))
  const division = torneo.fase.toLowerCase().match(/\b(apertura|clausura)\b/)?.[0]
  const rondas = new Map([[4, new Set()], [2, new Set()]])
  for (const evento of eventos) {
    if (!evento.date || evento.date < torneo.inicio || evento.season?.year !== torneo.edicion ||
      evento.status?.type?.name === 'STATUS_CANCELED') continue
    const fase = faseEvento(evento)
    if (division && !fase.toLowerCase().includes(division)) continue
    const siguiente = rondaEliminatoria(fase)
    if (!siguiente || siguiente >= (torneo.ronda ?? RONDA_SORTEO_DEFAULT)) continue
    const ronda = rondas.get(siguiente)
    if (!ronda) continue
    const equipos = equiposEvento(evento)
    if (equipos.length !== 2 || !equipos.every(equipo => ids.has(equipo.id))) continue
    equipos.forEach(equipo => ronda.add(equipo.id))
  }
  if (rondas.get(2).size === 2) return { fase: 'Final', activos: [...rondas.get(2)] }
  if (rondas.get(4).size === 4) return { fase: 'Semifinal', activos: [...rondas.get(4)] }
  return null
}

export async function consultarAvanceSorteo(torneo) {
  const cache = new Map()
  if (torneo.ronda === 2) return null
  const mes = mesSorteo(torneo.inicio)
  const calendarios = await Promise.all(mesesCercanos(mes, [0, 1])
    .map(fecha => cargarMesFormaEquipos(cache, torneo.ligaId, fecha)))
  return detectarAvanceSorteo(torneo, unirEventos(calendarios))
}

export const fechaSorteo = fecha => new Intl.DateTimeFormat('es-MX', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City',
}).format(new Date(fecha))

export const bolsaSorteo = sorteo => formatearMXN(sorteo.cuotaCentavos * (sorteo.ronda ?? RONDA_SORTEO_DEFAULT) / 100)
