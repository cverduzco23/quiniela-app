import { describe, expect, it } from 'vitest'
import { calcularAporteTemporada, calcularBoteDeJornada, calcularPremiosDeJornada } from './premiosTemporada.js'

describe('calcularPremiosDeJornada', () => {
  it('expone el bote total para los récords de temporada', () => {
    expect(calcularBoteDeJornada({ premioFijo: 100, cuota: 50 }, 3)).toBe(250)
  })

  it('acumula un premio fijo para el líder', () => {
    const jugadores = [{ puntos: 8 }, { puntos: 5 }]
    expect(calcularPremiosDeJornada(jugadores, { premioFijo: 500, cuota: 0 }))
      .toEqual([500, 0])
  })

  it('divide el premio entre líderes empatados', () => {
    const jugadores = [{ puntos: 8 }, { puntos: 8 }, { puntos: 5 }]
    expect(calcularPremiosDeJornada(jugadores, { premioFijo: 500, cuota: 0 }))
      .toEqual([250, 250, 0])
  })

  it('calcula el bote con la cantidad de participantes visibles', () => {
    const jugadores = [{ puntos: 8 }, { puntos: 5 }, { puntos: 2 }]
    expect(calcularPremiosDeJornada(jugadores, { premioFijo: 100, cuota: 50 }))
      .toEqual([250, 0, 0])
  })

  it('respeta la distribución de podio', () => {
    const jugadores = [{ puntos: 8 }, { puntos: 5 }, { puntos: 2 }]
    expect(calcularPremiosDeJornada(jugadores, { premioFijo: 1000, cuota: 0, modeloPremio: 'podio' }))
      .toEqual([700, 200, 100])
  })

  it('no entrega premios cuando se devuelve el bote', () => {
    const jugadores = [{ puntos: 8 }]
    expect(calcularPremiosDeJornada(jugadores, { premioFijo: 500, boteDevuelto: true }))
      .toEqual([0])
  })
})


describe('reparto de cuotas con la temporada', () => {
  it('aplica el porcentaje de cada jornada únicamente a sus cuotas', () => {
    const primera = { temporadaId: 'clausura', porcentajeTemporada: 20, cuota: 60, premioFijo: 100 }
    const siguiente = { temporadaId: 'clausura', porcentajeTemporada: 25, cuota: 100 }
    expect(calcularAporteTemporada(primera, 6)).toBe(72)
    expect(calcularBoteDeJornada(primera, 6)).toBe(388)
    expect(calcularAporteTemporada(siguiente, 6)).toBe(150)
    expect(calcularBoteDeJornada(siguiente, 6)).toBe(450)
    expect(calcularPremiosDeJornada([{ puntos: 8 }, { puntos: 8 }], primera)).toEqual([98, 98])
  })

  it('conserva el bote completo de las quinielas sin porcentaje guardado', () => {
    const anterior = { temporadaId: 'clausura', cuota: 50 }
    expect(calcularAporteTemporada(anterior, 6)).toBe(0)
    expect(calcularBoteDeJornada(anterior, 6)).toBe(300)
  })
})
