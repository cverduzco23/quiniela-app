import { cierreToDate } from './cierre'
import { esLigaESPN, normalizarEquipo } from './espn'
import { cargarMesFormaEquipos, consultarCalendarioForma, ultimosCincoPorEquipo } from './formaEquipos'
import { consultarNoticiasESPN, RENOVACION_NOTICIAS_MS, seleccionarNoticiasEquipos } from './noticiasEquipos'

export const ZONA_MENSAJE = 'America/Mexico_City'
const DIA_MS = 86400000
const formatoDia = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA_MENSAJE, year: 'numeric', month: '2-digit', day: '2-digit',
})
const formatoFecha = new Intl.DateTimeFormat('es-MX', {
  timeZone: ZONA_MENSAJE, day: 'numeric', month: 'long',
})
const formatoHora = new Intl.DateTimeFormat('es-MX', {
  timeZone: ZONA_MENSAJE, hour: 'numeric', minute: '2-digit', hour12: true,
})

export function fechaMensajeDelDia(ahora = new Date()) {
  const partes = Object.fromEntries(formatoDia.formatToParts(ahora).map(p => [p.type, p.value]))
  return `${partes.year}-${partes.month}-${partes.day}`
}

function numeroDia(fecha) {
  return Date.parse(`${fecha}T00:00:00Z`) / DIA_MS
}

function semilla(texto) {
  return Array.from(String(texto)).reduce((hash, c) => (hash * 31 + c.codePointAt(0)) >>> 0, 0)
}

export function planMensajeDelDia(quiniela, ahora = new Date()) {
  const fecha = fechaMensajeDelDia(ahora)
  const cierre = cierreToDate(quiniela?.cierre)
  const creada = cierreToDate(quiniela?.creada)
  if (quiniela?.cerrada || quiniela?.finalizada || (cierre && ahora >= cierre)) {
    return { estado: 'cerrada', fecha }
  }
  if (creada && ahora < creada) return { estado: 'pendiente', fecha }
  const partidos = (quiniela?.partidos ?? []).filter((p, i) =>
    p?.local?.trim() && p?.visitante?.trim() && !quiniela.resultados?.[i]?.cancelado &&
    (!p.hora || new Date(p.hora).getTime() > ahora.getTime())
  )
  if (!partidos.length) return { estado: 'sin-partidos', fecha }
  const dia = Math.max(0, numeroDia(fecha) - numeroDia(creada ? fechaMensajeDelDia(creada) : '2020-01-01'))
  const base = semilla(quiniela.id ?? quiniela.nombre ?? '')
  return {
    estado: 'abierta', fecha, cierre, dia,
    partido: partidos[(base + dia) % partidos.length],
    enfoque: (base + Math.floor(dia / partidos.length)) % 6,
  }
}

// El calendario, el cierre, el acceso y la renovación horaria de noticias
// invalidan el caché. La previa conserva su rotación por día de CDMX.
export function claveMensajeDelDia(quiniela, ahora = new Date(), link = '') {
  return JSON.stringify([
    3, fechaMensajeDelDia(ahora), Math.floor(ahora.getTime() / RENOVACION_NOTICIAS_MS),
    quiniela.id, quiniela.nombre, quiniela.codigoAcceso, link,
    cierreToDate(quiniela.creada)?.getTime(), cierreToDate(quiniela.cierre)?.getTime(),
    !!quiniela.cerrada, !!quiniela.finalizada,
    (quiniela.partidos ?? []).map((p, i) => [p.local, p.visitante, p.hora, p.espnId, p.ligaId, !!quiniela.resultados?.[i]?.cancelado]),
  ])
}

function fuentesEquipos(equipos, eventos, partido) {
  return equipos.map(equipo => {
    const competencia = eventos.find(e => String(e.id) === String(equipo.resultados[0]?.id))?.competitions?.[0]
    const team = competencia?.competitors?.find(c =>
      [c.team?.displayName, c.team?.shortDisplayName, c.team?.name].map(normalizarEquipo).includes(normalizarEquipo(equipo.nombre))
    )?.team
    return {
      nombre: `ESPN · ${equipo.nombre}`,
      url: /^\d+$/.test(String(team?.id ?? ''))
        ? `https://www.espn.com/soccer/team/results/_/id/${team.id}/league/${partido.ligaId}`
        : `https://www.espn.com/soccer/match/_/gameId/${equipo.resultados[0].id}`,
    }
  })
}

function construirInsight(plan, eventos, ahora) {
  const { partido, enfoque } = plan
  // La ventana evita presentar resultados de hace años como forma reciente.
  const recientes = eventos.filter(e => new Date(e.date).getTime() >= ahora.getTime() - 90 * DIA_MS)
  const rachas = ultimosCincoPorEquipo([
    { nombre: partido.local }, { nombre: partido.visitante },
  ], partido, recientes, ahora.getTime())
  const equipos = [partido.local, partido.visitante].map(nombre => ({ nombre, resultados: rachas.get(nombre) ?? [] }))
  const disponibles = equipos.filter(e => e.resultados.length >= 2)
  if (!disponibles.length) return null

  const equipo = disponibles[(enfoque + Math.floor(plan.dia / 6)) % disponibles.length]
  const muestra = `sus últimos ${equipo.resultados.length} partidos de esta competencia`
  const suma = campo => equipo.resultados.reduce((total, r) => total + r[campo], 0)
  let dato, pregunta
  switch (enfoque) {
    case 0: {
      // Un dato de forma por equipo. En tandas empatadas no se infiere victoria.
      const victorias = equipo.resultados.filter(r => r.goles > r.enContra).length
      dato = `${equipo.nombre} ganó ${victorias} de ${muestra}.`
      pregunta = '¿Le alcanza la forma reciente para ganar o ven empate?'
      break
    }
    case 1:
      dato = `${equipo.nombre} sumó ${suma('goles')} goles a favor en ${muestra}.`
      pregunta = `¿Cuántos goles le ponen a ${equipo.nombre} en su pronóstico?`
      break
    case 2:
      dato = `${equipo.nombre} recibió ${suma('enContra')} goles en ${muestra}.`
      pregunta = '¿Ven un marcador corto o un partido con varios goles?'
      break
    case 3: {
      const ceros = equipo.resultados.filter(r => r.enContra === 0).length
      dato = `${equipo.nombre} dejó su portería en cero en ${ceros} de ${muestra}.`
      pregunta = `¿Creen que ${equipo.nombre} pueda terminar este partido sin recibir gol?`
      break
    }
    case 4: {
      const ambos = equipo.resultados.filter(r => r.goles > 0 && r.enContra > 0).length
      dato = `En ${ambos} de los últimos ${equipo.resultados.length} partidos de ${equipo.nombre} en esta competencia, ambos equipos marcaron.`
      pregunta = '¿Esta vez anotan los dos o alguien se queda en cero?'
      break
    }
    default: {
      const ultimo = equipo.resultados[0]
      dato = `${equipo.nombre} viene de un ${ultimo.goles}-${ultimo.enContra} ante ${ultimo.rival} en esta competencia${ultimo.penales ? ', sin contar la tanda de penales' : ''}.`
      pregunta = '¿El último resultado les cambia el favorito o el marcador?'
    }
  }
  return {
    dato, pregunta, fuentes: fuentesEquipos([equipo], recientes, partido),
    detalleFuente: `ESPN. Muestra de hasta cinco partidos finalizados de esta competencia en los últimos 90 días. Los marcadores publicados pueden incluir prórroga; no se suman las tandas de penales.`,
  }
}

const PREGUNTAS_CALENDARIO = [
  '¿Qué resultado ven para este cruce: local, empate o visitante?',
  '¿Cuál sería su marcador y qué les hace elegirlo?',
  '¿Qué equipo creen que puede marcar primero y cómo cambiaría el partido?',
  '¿Se animan a poner empate en este partido? ¿Por qué?',
  '¿Ven goles de los dos equipos o una portería en cero?',
  '¿Es su partido más claro de la jornada o el que más dudas les genera?',
]
const ENTRADAS = [
  '¡Que tu pronóstico grite gol esta jornada!',
  '¡Un marcador bien pensado puede hacer la diferencia!',
  '¡La suerte también juega, pero tu análisis cuenta!',
  '¡Es momento de ponerle futbol a tu pronóstico!',
  '¡Que empiece la emoción desde nuestra quiniela!',
  '¡Tu intuición también tiene lugar en la cancha!',
  '¡Afina tu marcador y juega esta jornada con todo!',
  '¡El siguiente acierto puede ser el tuyo!',
  '¡Cada partido trae una nueva oportunidad de acertar!',
  '¡Pon a jugar tu conocimiento de futbol!',
  '¡Que la jornada nos encuentre con los pronósticos listos!',
  '¡Un buen pronóstico también se prepara antes del silbatazo!',
  '¡Acierta con cabeza y disfruta la jornada!',
  '¡La emoción del futbol también se vive en la quiniela!',
]

export function crearMensajeDelDia(quiniela, { ahora = new Date(), eventos = [], noticias = [], linkJugadores = '' } = {}) {
  const plan = planMensajeDelDia(quiniela, ahora)
  if (plan.estado !== 'abierta') return plan
  const { partido, cierre, fecha } = plan
  const insight = construirInsight(plan, eventos, ahora)
  // Se usa el titular completo o se descarta: recortarlo podría borrar una
  // negación o una condición. Una noticia de disponibilidad tiene prioridad;
  // el resto se usa si no contamos con una estadística verificada.
  const candidata = seleccionarNoticiasEquipos(partido, noticias, { ahora, eventos, maxPalabras: 22, maximo: 1 })[0]
  const noticia = candidata && (candidata.prioridad > 0 || !insight) ? candidata : null
  const fechaPartido = cierreToDate(partido.hora)
  const dato = noticia?.titulo ?? insight?.dato ?? (fechaPartido
    ? `El partido está programado para el ${formatoFecha.format(fechaPartido)} a las ${formatoHora.format(fechaPartido)} (CDMX).`
    : `Esta quiniela incluye ${quiniela.partidos.length} ${quiniela.partidos.length === 1 ? 'partido' : 'partidos'}.`)
  const esHoy = cierre && fechaMensajeDelDia(cierre) === fecha
  const avisoCierre = cierre
    ? `⏳ La quiniela cierra ${esHoy ? 'hoy' : `el ${formatoFecha.format(cierre)}`} a las ${formatoHora.format(cierre)} (CDMX).`
    : '⏳ La captura está abierta. ¡Registren sus pronósticos!'
  const enlace = linkJugadores || `https://quinielapp.fun/quiniela/${encodeURIComponent(quiniela.id)}`
  const fuentes = noticia ? [{ nombre: 'ESPN · Nota original', url: noticia.url }] : insight?.fuentes ?? []
  const pregunta = noticia ? '¿Esta noticia les cambia el favorito o el marcador?'
    : insight?.pregunta ?? PREGUNTAS_CALENDARIO[plan.enfoque]
  const tipoContenido = noticia ? 'noticia' : insight ? 'estadistica' : 'calendario'
  const detalleFuente = noticia
    ? `Reporte de ESPN publicado el ${formatoFecha.format(new Date(noticia.publicada))} a las ${formatoHora.format(new Date(noticia.publicada))} (CDMX). Se conserva el titular original.`
    : insight?.detalleFuente ?? 'Información del calendario registrada por el organizador de esta quiniela.'
  const texto = [
    `⚽ ${ENTRADAS[plan.dia % ENTRADAS.length]}`,
    avisoCierre,
    `👀 *${partido.local} vs. ${partido.visitante}:* ${dato}`,
    `💬 ${pregunta}`,
    [
      'Si todavía no han capturado, aquí pueden registrar sus pronósticos:', enlace,
      ...(quiniela.codigoAcceso ? [`🔑 Código: ${quiniela.codigoAcceso}`] : []),
    ].join('\n'),
  ].join('\n\n')
  return {
    estado: 'abierta', fecha, texto, fuentes, detalleFuente, tipoContenido,
    noticias: noticia ? [noticia] : [], conDatos: tipoContenido === 'estadistica',
    partido: `${partido.local} vs. ${partido.visitante}`,
  }
}

const cacheCalendarios = new Map()

export async function obtenerMensajeDelDia(quiniela, { ahora = new Date(), linkJugadores = '', fetchImpl = fetch, refrescarNoticias = false } = {}) {
  const plan = planMensajeDelDia(quiniela, ahora)
  if (plan.estado !== 'abierta') return plan
  let eventos = [], noticias = [], consultaFallida = false, noticiasFallidas = false
  const noticiasConsultadas = esLigaESPN(plan.partido.ligaId)
  if (noticiasConsultadas) {
    // Consultar meses anteriores a HOY, aunque el partido esté muy lejos.
    const referencia = { ...plan.partido, hora: ahora.toISOString() }
    const [forma, actualidad] = await Promise.allSettled([
      consultarCalendarioForma(referencia, (liga, mes) => cargarMesFormaEquipos(cacheCalendarios, liga, mes, fetchImpl)),
      consultarNoticiasESPN(plan.partido.ligaId, { ahora, fetchImpl, refrescar: refrescarNoticias }),
    ])
    if (forma.status === 'fulfilled') eventos = forma.value
    else consultaFallida = true
    if (actualidad.status === 'fulfilled') noticias = actualidad.value
    else noticiasFallidas = true
  }
  return {
    ...crearMensajeDelDia(quiniela, { ahora, eventos, noticias, linkJugadores }),
    consultaFallida, noticiasFallidas, noticiasConsultadas,
  }
}
