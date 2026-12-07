import { describe, expect, it } from 'vitest'
import { bolsaSorteo, detectarAvanceSorteo, detectarRondaSorteo, mesSorteo } from './sorteoLiguilla.js'

function cruce(dia, ids, fase = 'quarterfinals', mes = '11') {
  return {
    date: `2026-${mes}-${dia}T01:00:00Z`,
    season: { year: 2026, slug: `apertura---${fase}` },
    competitions: [
      { competitors: ids.map(id => ({ team: { id, displayName: `Equipo ${id}` } })) },
    ],
  }
}

const cuartos = [['1', '2'], ['3', '4'], ['5', '6'], ['7', '8']].flatMap(ids => [
  cruce('28', ids), cruce('02', [...ids].reverse(), 'quarterfinals', '12'),
])

describe('equipos en cuartos según ESPN', () => {
  it('agrupa los cuatro cruces sin repetir equipos aunque haya ida y vuelta en meses distintos', () => {
    const [torneo] = detectarRondaSorteo(cuartos, 'mex.1', '2026-11', 8)
    expect(torneo.equipos.map(equipo => equipo.id)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8'])
    expect(torneo.inicio).toBe('2026-11-28T01:00:00Z')
    expect(detectarRondaSorteo(cuartos, 'mex.1', '2026-12', 8)).toEqual([])
  })

  it('espera a que estén confirmados los cuatro cruces', () => {
    expect(detectarRondaSorteo(cuartos.slice(0, 6), 'mex.1', '2026-11', 8)).toEqual([])
  })

  it('solo marca eliminados cuando ESPN identifica una siguiente ronda completa', () => {
    const [torneo] = detectarRondaSorteo(cuartos, 'mex.1', '2026-11', 8)
    const semi1 = cruce('04', ['1', '3'], 'semifinals', '12')
    const semi2 = cruce('05', ['5', '7'], 'semifinals', '12')
    const final = cruce('11', ['3', '5'], 'finals', '12')
    expect(detectarAvanceSorteo(torneo, [semi1])).toBeNull()
    expect(detectarAvanceSorteo(torneo, [semi1, semi2])).toEqual({ fase: 'Semifinal', activos: ['1', '3', '5', '7'] })
    expect(detectarAvanceSorteo(torneo, [semi1, semi2, final])).toEqual({ fase: 'Final', activos: ['3', '5'] })
  })

  it('detecta semifinales de ida y vuelta y una final de dos equipos', () => {
    const primera = cruce('04', ['1', '3'], 'semifinals', '12')
    const vuelta = cruce('07', ['3', '1'], 'semifinals', '12')
    const segunda = cruce('04', ['5', '7'], 'semifinals', '12')
    const final = cruce('11', ['3', '5'], 'finals', '12')
    const eventos = [primera, vuelta, segunda, final]
    const [semifinales] = detectarRondaSorteo(eventos, 'mex.1', '2026-12', 4)
    const [finalistas] = detectarRondaSorteo(eventos, 'mex.1', '2026-12', 2)
    expect(semifinales.equipos.map(equipo => equipo.id)).toEqual(['1', '3', '5', '7'])
    expect(finalistas.equipos.map(equipo => equipo.id)).toEqual(['3', '5'])
    expect(detectarAvanceSorteo(semifinales, eventos)).toEqual({ fase: 'Final', activos: ['3', '5'] })
    expect(detectarAvanceSorteo(finalistas, eventos)).toBeNull()
  })

  it('usa el mes en Ciudad de México y calcula la bolsa de la ronda guardada', () => {
    expect(mesSorteo('2026-12-01T01:00:00Z')).toBe('2026-11')
    expect(bolsaSorteo({ ronda: 4, cuotaCentavos: 10000 })).toBe('$400')
    expect(bolsaSorteo({ ronda: 2, cuotaCentavos: 10000 })).toBe('$200')
    expect(bolsaSorteo({ cuotaCentavos: 10000 })).toBe('$800')
  })

})
