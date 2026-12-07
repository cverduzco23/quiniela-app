import { randomInt } from 'node:crypto'

import { RONDAS_SORTEO, RONDA_SORTEO_DEFAULT } from './rondasSorteo.js'

class DatosInvalidos extends Error {
  code = 'sorteo-datos-invalidos'
}

const exigir = (condicion, mensaje) => {
  if (!condicion) throw new DatosInvalidos(mensaje)
}

const nombreLimpio = (valor, maximo) => {
  exigir(typeof valor === 'string' && valor.length <= 300, 'Hay un nombre inválido.')
  const nombre = valor.trim().replace(/\s+/g, ' ')
  exigir(nombre.length <= maximo, `El nombre puede tener máximo ${maximo} caracteres.`)
  return nombre
}

export function validarBorradorSorteo(datos, completo = false) {
  const nombre = nombreLimpio(datos?.nombre, 80)
  exigir(nombre.length >= 2, 'Escribe un nombre para el sorteo.')
  const ronda = datos.ronda ?? RONDA_SORTEO_DEFAULT
  exigir(RONDAS_SORTEO.some(opcion => opcion.cupos === ronda), 'Elige cuartos de final, semifinales o final.')
  const cuotaCentavos = datos.cuotaCentavos
  exigir(Number.isSafeInteger(cuotaCentavos) && cuotaCentavos > 0 && cuotaCentavos <= 10_000_000,
    'Escribe una cuota válida mayor a cero y de hasta $100,000 MXN.')

  exigir(Array.isArray(datos.jugadores) && datos.jugadores.length === ronda, `La ronda seleccionada tiene ${ronda} cupos.`)
  const jugadores = datos.jugadores.map(jugador => {
    const nombre = nombreLimpio(jugador?.nombre, 60)
    return { nombre, pagado: !!nombre && jugador.pagado === true }
  })
  const nombres = jugadores.map(jugador => jugador.nombre.toLocaleLowerCase('es-MX')).filter(Boolean)
  exigir(new Set(nombres).size === nombres.length, 'Cada participante debe tener un nombre distinto.')

  let torneo = null
  if (datos.torneo != null) {
    const { ligaId, fase, edicion, inicio, equipos } = datos.torneo
    exigir((datos.torneo.ronda ?? RONDA_SORTEO_DEFAULT) === ronda, 'Importa los equipos de la ronda seleccionada.')
    exigir(typeof ligaId === 'string' && /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/i.test(ligaId) && ligaId.length <= 100, 'La competencia no es válida.')
    exigir(typeof inicio === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(inicio) && Number.isFinite(Date.parse(inicio)), 'La fecha de la ronda no es válida.')
    exigir(Number.isInteger(edicion) && edicion >= 1900 && edicion < 2200, 'La edición del torneo no es válida.')
    exigir(Array.isArray(equipos) && equipos.length === ronda, `Confirma los ${ronda} equipos de la ronda.`)
    const limpios = equipos.map(equipo => {
      const id = equipo?.id
      const nombre = nombreLimpio(equipo?.nombre, 100)
      exigir(typeof id === 'string' && /^\d{1,20}$/.test(id) && nombre.length > 0, 'Hay un equipo inválido.')
      const escudo = typeof equipo.escudo === 'string' && equipo.escudo.length <= 400 &&
        /^https:\/\/a\.espncdn\.com\//.test(equipo.escudo) ? equipo.escudo : ''
      return { id, nombre, escudo }
    })
    exigir(new Set(limpios.map(equipo => equipo.id)).size === ronda, 'Hay equipos repetidos.')
    torneo = { ligaId, ronda, fase: nombreLimpio(fase, 100), edicion, inicio, equipos: limpios }
  }
  if (completo) {
    exigir(torneo && jugadores.every(jugador => jugador.nombre && jugador.pagado),
      `Se necesitan ${ronda} equipos y ${ronda} jugadores con su cuota confirmada.`)
  }
  return { nombre, ronda, cuotaCentavos, torneo, jugadores }
}

export function asignacionesSorteo(jugadores, equipos, modo, manual, azar = randomInt) {
  exigir(modo === 'automatico' || modo === 'papelitos', 'Elige el método del sorteo.')
  const cupos = equipos.length
  exigir(jugadores.length === cupos && RONDAS_SORTEO.some(opcion => opcion.cupos === cupos),
    'Los participantes no coinciden con los equipos de la ronda.')
  const ids = equipos.map(equipo => equipo.id)
  let orden = manual
  if (modo === 'automatico') {
    orden = [...ids]
    for (let i = orden.length - 1; i > 0; i--) {
      const j = azar(i + 1)
      ;[orden[i], orden[j]] = [orden[j], orden[i]]
    }
  }
  exigir(Array.isArray(orden) && orden.length === cupos &&
    new Set(orden).size === cupos && orden.every(id => ids.includes(id)),
  'Asigna un equipo diferente a cada jugador.')
  return jugadores.map((jugador, indice) => ({ nombre: jugador.nombre, equipoId: orden[indice] }))
}
