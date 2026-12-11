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
    2, fechaMensajeDelDia(ahora), Math.floor(ahora.getTime() / RENOVACION_NOTICIAS_MS),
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

  const equipo = disponibles[enfoque % disponibles.length]
  const muestra = `${equipo.resultados.length} partidos recientes finalizados de esta competencia`
  const suma = campo => equipo.resultados.reduce((total, r) => total + r[campo], 0)
  let dato, lectura, pregunta, usados = [equipo]
  switch (enfoque) {
    case 0: {
      const resumen = e => {
        const g = e.resultados.filter(r => r.goles > r.enContra).length
        const emp = e.resultados.filter(r => r.goles === r.enContra).length
        const per = e.resultados.length - g - emp
        return `${e.nombre}: ${g} con victoria, ${emp} con empate y ${per} con derrota en una muestra de ${e.resultados.length} partidos recientes de esta competencia.`
      }
      usados = disponibles
      dato = disponibles.map(resumen).join(' ')
      if (disponibles.some(e => e.resultados.some(r => r.penales))) dato += ' Los empates se cuentan antes de la tanda de penales.'
      lectura = 'Comparen también a qué rivales enfrentaron: dos rachas similares pueden venir de calendarios muy distintos.'
      pregunta = '¿La forma reciente les alcanza para elegir favorito o ven empate?'
      break
    }
    case 1:
      dato = `${equipo.nombre} sumó ${suma('goles')} goles a favor en ${muestra}.`
      lectura = 'Para pensar el marcador, contrasten esa producción con los goles que viene recibiendo el rival.'
      pregunta = `¿Cuántos goles le ponen a ${equipo.nombre} en su pronóstico?`
      break
    case 2:
      dato = `${equipo.nombre} recibió ${suma('enContra')} goles en ${muestra}.`
      lectura = 'Cruzar este dato con el ataque del rival ayuda a pensar si esperan un marcador corto o abierto.'
      pregunta = '¿Ven un marcador corto o un partido con varios goles?'
      break
    case 3: {
      const ceros = equipo.resultados.filter(r => r.enContra === 0).length
      dato = `${equipo.nombre} terminó sin recibir gol en ${ceros} de ${muestra}.`
      lectura = 'Este dato sirve para revisar cuántos goles le asignan al rival en su marcador.'
      pregunta = `¿Creen que ${equipo.nombre} pueda terminar este partido sin recibir gol?`
      break
    }
    case 4: {
      const ambos = equipo.resultados.filter(r => r.goles > 0 && r.enContra > 0).length
      dato = `En ${ambos} de ${muestra} de ${equipo.nombre}, ambos equipos marcaron.`
      lectura = 'Si esperan goles de ambos, piensen también si alguno tiene argumentos para llevarse la victoria.'
      pregunta = '¿Esta vez anotan los dos o alguien se queda en cero?'
      break
    }
    default: {
      const ultimo = equipo.resultados[0]
      dato = `El ${formatoFecha.format(new Date(ultimo.fecha))}, ${equipo.nombre} terminó ${ultimo.goles}-${ultimo.enContra} ante ${ultimo.rival}, ${ultimo.esLocal ? 'como local' : 'como visitante'}, en esta competencia.`
      if (ultimo.penales) dato += ' Ese marcador no incluye la tanda de penales.'
      lectura = 'Revisen también quién fue el rival y dónde se jugó antes de trasladar ese resultado al pronóstico de hoy.'
      pregunta = '¿Qué pesa más en su elección: el último resultado o la trayectoria reciente?'
    }
  }
  return { dato, lectura, pregunta, fuentes: fuentesEquipos(usados, recientes, partido) }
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
  'La jornada empieza en el grupo', 'Un dato para pensar la quiniela',
  'Pongamos este cruce sobre la mesa', 'La previa de hoy',
  'Un minuto para afinar el pronóstico', 'Hoy miramos este partido',
  'Antes de elegir el marcador',
]

export function crearMensajeDelDia(quiniela, { ahora = new Date(), eventos = [], noticias = [], linkJugadores = '' } = {}) {
  const plan = planMensajeDelDia(quiniela, ahora)
  if (plan.estado !== 'abierta') return plan
  const { partido, cierre, fecha } = plan
  const insight = construirInsight(plan, eventos, ahora)
  const actualidad = seleccionarNoticiasEquipos(partido, noticias, { ahora, eventos })
  const fechaPartido = cierreToDate(partido.hora)
  const dato = insight?.dato ?? (fechaPartido
    ? `Este cruce está programado para el ${formatoFecha.format(fechaPartido)} a las ${formatoHora.format(fechaPartido)} (hora CDMX).`
    : 'Este cruce forma parte de nuestra quiniela. Es momento de comparar a los dos equipos antes de elegir el resultado.')
  const esHoy = cierre && fechaMensajeDelDia(cierre) === fecha
  const avisoCierre = cierre
    ? `⏳ ${esHoy ? '¡Hoy cierra la quiniela!' : 'Cierre de captura:'} ${formatoFecha.format(cierre)} a las ${formatoHora.format(cierre)} (hora CDMX).`
    : '⏳ La captura está abierta. Aprovechen para preparar sus pronósticos.'
  const enlace = linkJugadores || `https://quinielapp.fun/quiniela/${encodeURIComponent(quiniela.id)}`
  const fuentes = insight?.fuentes ?? []
  const texto = [
    `⚽ *${quiniela.nombre}*`,
    `📅 ${formatoFecha.format(ahora)} · ${ENTRADAS[plan.dia % ENTRADAS.length]}`,
    '', avisoCierre, '',
    `👀 *${partido.local} vs. ${partido.visitante}*`, dato,
    '', `💡 ${insight?.lectura ?? 'Antes de decidir, comparen resultados recientes y revisen las bajas confirmadas. Un nombre conocido no cuenta toda la historia.'}`,
    ...(actualidad.length ? [
      '', '📰 *Noticias recientes, reportadas por ESPN*',
      ...actualidad.flatMap(n => [
        `• ${formatoFecha.format(new Date(n.publicada))}, ${formatoHora.format(new Date(n.publicada))} (CDMX): ${n.titulo}`,
        n.url,
      ]),
    ] : []),
    '', `💬 ${insight?.pregunta ?? PREGUNTAS_CALENDARIO[plan.enfoque]}`,
    '', 'Si ya capturaron, compartan su lectura en el grupo. Si todavía no, aquí pueden registrar sus pronósticos:', enlace,
    ...(quiniela.codigoAcceso ? [`🔑 Código: ${quiniela.codigoAcceso}`] : []),
    '', ...(fuentes.length
      ? ['📊 Fuente: ESPN. Muestra de los últimos 90 días en esta competencia; no representa todos sus torneos.', ...fuentes.map(f => f.url)]
      : ['📋 Fuente: calendario de esta quiniela.']),
  ].join('\n')
  return { estado: 'abierta', fecha, texto, fuentes, noticias: actualidad, conDatos: !!insight, partido: `${partido.local} vs. ${partido.visitante}` }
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
