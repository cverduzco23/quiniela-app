import { describe, expect, it } from 'vitest'
import { calcularPremioAcumulado } from './premioAcumuladoTemporada.js'

const tabla = (...puntos) => puntos.map(valor => ({ puntos: valor }))

describe('premio acumulado de temporada', () => {
  it('reparte 60/25/15 en el podio y conserva la bolsa total', () => {
    expect(calcularPremioAcumulado(tabla(45, 43, 41, 39), 1200)).toEqual({
      posiciones: [1, 2, 3, 4], porLugar: [720, 300, 180], porJugador: [720, 300, 180, 0],
    })
  })

  it('suma lugares empatados, incluso en el corte del podio', () => {
    expect(calcularPremioAcumulado(tabla(45, 43, 41, 41, 39), 1200).porJugador)
      .toEqual([720, 300, 90, 90, 0])
    expect(calcularPremioAcumulado(tabla(45, 45, 41), 1200)).toMatchObject({
      posiciones: [1, 1, 3], porJugador: [510, 510, 180],
    })
  })

  it('distribuye todos los centavos y maneja temporadas con menos jugadores', () => {
    expect(calcularPremioAcumulado(tabla(45, 45, 45, 45), 100.01).porJugador)
      .toEqual([25.01, 25, 25, 25])
    expect(calcularPremioAcumulado(tabla(45), 10.01).porJugador).toEqual([10.01])
    expect(calcularPremioAcumulado([], 100).porJugador).toEqual([])
  })
})
