export const REPARTO_PREMIO_TEMPORADA = [60, 25, 15]

export function calcularPremioAcumulado(tabla, fondo) {
  const pesos = REPARTO_PREMIO_TEMPORADA.slice(0, tabla.length)
  const totalPesos = pesos.reduce((total, peso) => total + peso, 0)
  const total = Math.max(0, Math.round((Number(fondo) || 0) * 100))
  let acumulado = 0
  let usado = 0
  const porLugar = pesos.map(peso => {
    acumulado += peso
    const corte = Math.round(total * acumulado / totalPesos)
    const importe = corte - usado
    usado = corte
    return importe
  })

  const posiciones = []
  const porJugador = []
  for (let inicio = 0; inicio < tabla.length;) {
    let fin = inicio + 1
    while (fin < tabla.length && tabla[fin].puntos === tabla[inicio].puntos) fin++
    const bolsa = porLugar.slice(inicio, fin).reduce((suma, centavos) => suma + centavos, 0)
    const base = Math.floor(bolsa / (fin - inicio))
    const sobrantes = bolsa % (fin - inicio)
    for (let i = inicio; i < fin; i++) {
      posiciones.push(inicio + 1)
      porJugador.push((base + Number(i - inicio < sobrantes)) / 100)
    }
    inicio = fin
  }

  return { posiciones, porLugar: porLugar.map(centavos => centavos / 100), porJugador }
}
