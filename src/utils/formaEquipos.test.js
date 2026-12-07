import { describe, expect, it } from 'vitest'
import { armarFormaEquipos, rondaEliminatoria, ultimosCincoPorEquipo } from './formaEquipos'

function partidoESPN(id, dia, local, visitante, slug, opciones = {}) {
  const equipo = nombre => ({ id: nombre, displayName: nombre })
  const { marcador = [1, 0], penales = [], juego, completed = true } = opciones
  return {
    id, date: `2026-12-${dia}T20:00:00Z`, season: { year: 2026, slug },
    status: { type: { state: completed ? 'post' : 'pre', completed } },
    competitions: [{
      series: juego ? { totalCompetitions: 2 } : undefined,
      leg: juego ? { value: juego } : undefined,
      competitors: [
        { team: equipo(local), homeAway: 'home', score: marcador[0], shootoutScore: penales[0] },
        { team: equipo(visitante), homeAway: 'away', score: marcador[1], shootoutScore: penales[1] },
      ],
    }],
  }
}

describe('forma de los equipos en ESPN', () => {
  const ahora = Date.parse('2026-12-09T00:00:00Z')
  const final = { espnId: 'final', local: 'Azul', visitante: 'Verde', hora: '2026-12-10T20:00' }

  it('muestra ida y vuelta de semifinal aunque haya otro partido intermedio', () => {
    const eventos = [
      partidoESPN('ida', '01', 'Azul', 'Amarillo', 'apertura---semifinals', { juego: 1, marcador: [2, 0] }),
      partidoESPN('vuelta', '04', 'Amarillo', 'Azul', 'apertura---semifinals', { juego: 2, marcador: [1, 0] }),
      partidoESPN('semis-verde', '04', 'Rojo', 'Verde', 'apertura---semifinals', { marcador: [1, 1], penales: [2, 4] }),
      partidoESPN('intermedio', '07', 'Azul', 'Rojo', 'apertura'),
      partidoESPN('final', '10', 'Azul', 'Verde', 'apertura---finals', { completed: false }),
    ]
    const datos = armarFormaEquipos(final, eventos, ahora)
    expect(datos.ronda).toBe(2)
    expect(datos.equipos[0].resultados.map(r => r.id)).toEqual(['ida', 'vuelta'])
    expect(datos.equipos[0].global).toEqual([2, 1])
    expect(datos.equipos[1].resultados[0].penales).toEqual([4, 2])
    expect(datos.equipos[1].global).toBeNull()
  })

  it('muestra hasta tres resultados finalizados y omite partidos futuros o en curso', () => {
    const actual = { ...final, espnId: 'actual' }
    const eventos = [
      ...['01', '02', '03', '04'].map(dia => partidoESPN(dia, dia, 'Azul', 'Rojo', 'liga')),
      partidoESPN('en-curso', '08', 'Azul', 'Rojo', 'liga', { completed: false }),
      partidoESPN('actual', '10', 'Azul', 'Verde', 'liga'),
    ]
    const datos = armarFormaEquipos(actual, eventos, ahora)
    expect(datos.ronda).toBeNull()
    expect(datos.equipos[0].resultados.map(r => r.id)).toEqual(['04', '03', '02'])
    expect(datos.equipos[1].resultados).toEqual([])
    expect(rondaEliminatoria('Apertura - Quarterfinals')).toBe(8)
    expect(rondaEliminatoria('3rd Place Match')).toBeNull()
  })

  it('devuelve hasta cinco resultados por ID de ESPN, del más reciente al más antiguo', () => {
    const eventos = ['01', '02', '03', '04', '05', '06'].map(dia =>
      partidoESPN(dia, dia, 'Azul', 'Rojo', 'liga'))
    eventos.push(partidoESPN('en-curso', '08', 'Azul', 'Verde', 'liga', { completed: false }))
    const rachas = ultimosCincoPorEquipo([
      { id: 'Azul', nombre: 'Nombre alternativo' },
      { id: 'Verde', nombre: 'Verde' },
    ], final, eventos, ahora)
    expect(rachas.get('Azul').map(r => r.id)).toEqual(['06', '05', '04', '03', '02'])
    expect(rachas.get('Verde')).toEqual([])
  })

})
