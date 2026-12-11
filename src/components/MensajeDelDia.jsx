import { useEffect, useId, useState } from 'react'
import { claveMensajeDelDia, obtenerMensajeDelDia, planMensajeDelDia } from '../utils/mensajeDelDia'

function Icono({ nombre, size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {nombre === 'copy' ? <><rect x="8" y="8" width="12" height="13" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></>
        : nombre === 'check' ? <path d="m5 12 4 4L19 6" />
          : nombre === 'refresh' ? <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M6.1 6a8 8 0 0 1 13 2L20 12M4 12l.9 4a8 8 0 0 0 13 2" /></>
          : <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 11h18M8 15h3M8 18h6" /></>}
    </svg>
  )
}

const ESTADOS = {
  cerrada: ['La captura ya cerró', 'Los recordatorios diarios estuvieron disponibles hasta el cierre de esta quiniela.'],
  pendiente: ['Disponible desde su creación', 'El mensaje del día aparecerá cuando comience esta quiniela.'],
  'sin-partidos': ['Sin partidos por anunciar', 'Agrega partidos que todavía no hayan comenzado para preparar la previa del grupo.'],
}

function leerEdicion(storageKey, clave) {
  try {
    const edicion = JSON.parse(localStorage.getItem(storageKey))
    return edicion?.clave === clave && typeof edicion.datos?.texto === 'string' ? edicion.datos : null
  } catch { return null }
}

export function MensajeDelDia({ quiniela, linkJugadores }) {
  const tituloId = useId()
  const [ahora, setAhora] = useState(() => new Date())
  const [resuelto, setResuelto] = useState(null)
  const [intento, setIntento] = useState(0)
  const [copiado, setCopiado] = useState('')
  const [errorCopia, setErrorCopia] = useState('')
  const plan = planMensajeDelDia(quiniela, ahora)
  const clave = claveMensajeDelDia(quiniela, ahora, linkJugadores)
  const storageKey = `quinielapp:mensaje-del-dia:${quiniela.id}`
  const datos = resuelto?.clave === clave ? resuelto.datos : null
  const copiaFallida = !!datos?.texto && errorCopia === datos.texto
  const cargando = plan.estado === 'abierta' && !datos
  const estado = ESTADOS[plan.estado]

  useEffect(() => {
    const actualizar = () => setAhora(new Date())
    const timer = window.setInterval(actualizar, 30000)
    window.addEventListener('focus', actualizar)
    document.addEventListener('visibilitychange', actualizar)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', actualizar)
      document.removeEventListener('visibilitychange', actualizar)
    }
  }, [])

  useEffect(() => {
    if (plan.estado !== 'abierta') return
    let vigente = true
    const guardado = leerEdicion(storageKey, clave)
    const cargar = guardado ? Promise.resolve(guardado) : obtenerMensajeDelDia(quiniela, { ahora, linkJugadores, refrescarNoticias: intento > 0 })
    cargar.then(edicion => {
      if (!vigente) return
      setResuelto({ clave, datos: edicion })
      if (!edicion.consultaFallida && !edicion.noticiasFallidas) {
        try { localStorage.setItem(storageKey, JSON.stringify({ clave, datos: edicion })) } catch { /* El mensaje funciona sin almacenamiento. */ }
      }
    })
    return () => { vigente = false }
    // La clave incluye los campos usados, el día y la renovación horaria.
    // El reloj solo consulta al cambiar esa edición, no cada treinta segundos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave, intento, plan.estado, storageKey])

  useEffect(() => {
    if (!copiado) return
    const timer = window.setTimeout(() => setCopiado(''), 2500)
    return () => window.clearTimeout(timer)
  }, [copiado])

  const actualizar = () => {
    try { localStorage.removeItem(storageKey) } catch { /* El caché es opcional. */ }
    setResuelto(null)
    setAhora(new Date())
    setIntento(n => n + 1)
  }

  const copiar = async () => {
    const momento = new Date()
    if (planMensajeDelDia(quiniela, momento).estado !== 'abierta' || claveMensajeDelDia(quiniela, momento, linkJugadores) !== clave) {
      setAhora(momento)
      return
    }
    setErrorCopia('')
    try {
      await navigator.clipboard.writeText(datos.texto)
      setCopiado(datos.texto)
    } catch {
      setCopiado('')
      setErrorCopia(datos.texto)
    }
  }

  return (
    <section className="admin-daily-message" aria-labelledby={tituloId} aria-busy={cargando}>
      <header className="admin-daily-message-heading">
        <div>
          <h3 id={tituloId}><Icono nombre="calendar" /> Mensaje del día</h3>
          <p>Listo para WhatsApp: un recordatorio, un solo dato o noticia y una pregunta para el grupo.</p>
        </div>
        <time className="admin-daily-message-date" dateTime={plan.fecha}>
          {new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', timeZone: 'America/Mexico_City' }).format(ahora)}
        </time>
      </header>

      {estado ? (
        <div className="admin-daily-message-state" role="status"><strong>{estado[0]}</strong><p>{estado[1]}</p></div>
      ) : cargando ? (
        <div className="admin-daily-message-state" role="status"><strong>Preparando la previa de hoy…</strong><p>Consultando resultados y noticias recientes de los equipos.</p></div>
      ) : datos?.texto ? (
        <>
          <div className="admin-daily-message-meta">
            <span>{datos.tipoContenido === 'noticia' ? 'Noticia de ESPN' : datos.conDatos ? 'Dato de ESPN' : 'Calendario de tu quiniela'}</span>
            <span>Cambia cada día · Hora CDMX</span>
          </div>
          {datos.noticiasConsultadas && (
            <div className="admin-daily-message-news-status">
              <p>{datos.noticiasFallidas ? 'No se pudieron consultar las noticias. Conservamos los datos disponibles.'
                : 'La fuente y sus detalles se consultan aquí en la app.'}</p>
              <button type="button" className="admin-daily-message-refresh" onClick={actualizar}>
                <Icono nombre="refresh" size={14} /> Actualizar noticias
              </button>
            </div>
          )}
          <pre className="admin-daily-message-preview" tabIndex={0} aria-label="Mensaje del día listo para copiar">{datos.texto}</pre>
          {datos.consultaFallida && (
            <div className="admin-daily-message-retry" role="status">
              <p>No se pudieron consultar los resultados de ESPN. Puedes compartir la previa con la información disponible o reintentar.</p>
              <button type="button" onClick={actualizar}>Reintentar</button>
            </div>
          )}
          <button type="button" className={`admin-daily-message-copy${copiado === datos.texto ? ' is-copied' : ''}`} onClick={copiar}>
            <Icono nombre={copiado === datos.texto ? 'check' : 'copy'} />
            {copiado === datos.texto ? 'Copiado al portapapeles' : 'Copiar mensaje del día'}
          </button>
          <details className="admin-daily-message-source" key={datos.texto}>
            <summary>Ver fuente del {datos.tipoContenido === 'noticia' ? 'reporte' : 'dato'}</summary>
            <div>
              <p>{datos.detalleFuente}</p>
              {datos.fuentes.map(fuente => (
                <a key={fuente.url} href={fuente.url} target="_blank" rel="noopener noreferrer">{fuente.nombre} ↗</a>
              ))}
            </div>
          </details>
          <p className={`admin-daily-message-note${copiaFallida ? ' is-error' : ''}`} role="status">
            {copiaFallida ? 'No se pudo copiar. Selecciona el texto del mensaje y cópialo manualmente.' : 'Una nueva previa cada día hasta el cierre. Actualiza las noticias antes de compartir.'}
          </p>
        </>
      ) : null}
    </section>
  )
}
