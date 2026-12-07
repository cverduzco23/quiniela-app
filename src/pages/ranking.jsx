import { useState, useEffect, useRef } from 'react'
import { Link, useSearchParams, useParams } from 'react-router-dom'
import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore'
import { db, track } from '../firebase'
import { registrarVisita, registrarVisitaQuiniela, registrarEnVivo } from '../utils/analytics'
import { getResultado } from '../utils/scoring'
import { findEventByTeamsAndDate, marcadorDeEvento, eventoDesdeSummary, fetchEventosScoreboard } from '../utils/espn'
import { necesitaMarcadorEnVivo } from '../utils/estadoPartido'
import { quinielaCerrada, quinielaFinalizada, cierreToDate, nivelUrgenciaCierre } from '../utils/cierre'
import { RankingTable } from '../components/RankingTable'
import { CuentaRegresiva } from '../components/CuentaRegresiva'
import { Footer } from '../components/Footer'
import { BotonEstado, EstadoCarga, EstadoPantalla } from '../components/EstadoPantalla'
import { MENSAJES_WA, waLink } from '../utils/whatsapp'
import { BrandMark } from '../components/Brand'
import { ProgresoPasos } from '../components/ProgresoPasos'

// React Router desmonta el ranking al abrir otra pantalla. Conservamos la
// última versión de cada ranking durante la sesión para que Back pueda pintarlo
// de inmediato mientras la lectura de Firestore lo actualiza en segundo plano.
const rankingCache = new Map()

function formatCierreRegistro(value) {
  const d = cierreToDate(value)
  if (!d) return ''
  const hoy = new Date()
  const esHoy = d.getFullYear() === hoy.getFullYear() &&
    d.getMonth() === hoy.getMonth() &&
    d.getDate() === hoy.getDate()
  const hora = d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })
  if (esHoy) return `Cierra hoy a las ${hora}, cuando arranca el primer partido.`
  const fecha = d.toLocaleDateString('es-MX', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).replace(',', '')
  return `Cierra el ${fecha} a las ${hora}, cuando arranca el primer partido.`
}

export default function Ranking() {
  const [searchParams] = useSearchParams()
  const { id: idDeRuta } = useParams()
  // Acepta /ranking/<id> (ruta nueva) y /ranking?q=<id> (links viejos ya compartidos).
  const quinielaId = idDeRuta || searchParams.get('q')
  const vieneDeAdmin = searchParams.get('from') === 'admin'
  const datosEnCache = quinielaId ? rankingCache.get(quinielaId) : null

  const [quiniela, setQuiniela]         = useState(() => datosEnCache?.quiniela ?? null)
  const [predicciones, setPredicciones] = useState(() => datosEnCache?.predicciones ?? [])
  const [reacciones, setReacciones]     = useState({})
  const [cargando, setCargando]         = useState(() => !datosEnCache)
  const [error, setError]               = useState(null)
  const [liveScores, setLiveScores]     = useState({})
  const [liveStats, setLiveStats]       = useState({})
  const [liveEventos, setLiveEventos]   = useState({})
  const [livePenales, setLivePenales]   = useState({})
  const [ultimaAct, setUltimaAct]       = useState(null)
  const [actualizando, setActualizando] = useState(false)
  const [mostrarReglas, setMostrarReglas] = useState(false)
  const ultimaCargaIniciada = useRef(0)
  const espectadoresRanking = useRankingPresence(quinielaId)

  // Carga de datos (lectura puntual, no escucha permanente)
  // Usamos getDoc/getDocs (una sola lectura) en vez de onSnapshot. Una escucha
  // en tiempo real mantiene una conexión ABIERTA por pestaña; iOS (donde todos
  // los navegadores (incluido Chrome) usan el motor de Safari) limita las
  // conexiones por sitio (~6), así que al abrir varias pestañas del mismo enlace
  // la siguiente se quedaba "Cargando…" sin conexión libre. Con lecturas
  // puntuales cada pestaña pide los datos, los recibe y suelta la conexión.
  // Los marcadores en vivo vienen de ESPN cada 90s (no de Firebase), así que no
  // perdemos nada de "tiempo real"; los datos se refrescan en ese mismo ciclo.
  const cargarDatos = async ({ omitirSiReciente = false } = {}) => {
    if (!quinielaId) return false
    const ahora = Date.now()
    // `pageshow` y `visibilitychange` suelen dispararse juntos al regresar con
    // las flechas del navegador. Evitamos repetir la misma lectura en esa ráfaga.
    if (omitirSiReciente && ahora - ultimaCargaIniciada.current < 1500) return true
    ultimaCargaIniciada.current = ahora
    const [snapQ, snapP] = await Promise.all([
      getDoc(doc(db, 'quinielas', quinielaId)),
      getDocs(query(collection(db, 'predicciones'), where('quinielaId', '==', quinielaId))),
    ])
    if (!snapQ.exists()) { setError('not-found'); setCargando(false); return false }
    const datosQ = snapQ.data()
    const ocultosIds = datosQ.ocultos ?? []
    const siguienteQuiniela = { id: snapQ.id, ...datosQ }
    const siguientesPredicciones = snapP.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .filter(p => !ocultosIds.includes(p.id))
    rankingCache.set(quinielaId, {
      quiniela: siguienteQuiniela,
      predicciones: siguientesPredicciones,
    })
    setQuiniela(siguienteQuiniela)
    setPredicciones(siguientesPredicciones)
    setError(null)
    setCargando(false)
    return true
  }

  // Carga inicial + reintento. `intento` se incrementa cuando una lectura
  // tarda demasiado para forzar una nueva consulta.
  const [intento, setIntento] = useState(0)
  useEffect(() => {
    if (!quinielaId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCargando(false); setError('no-id'); return
    }
    let activo = true
    let respondio = false
    cargarDatos().then(ok => { if (ok) respondio = true }).catch(() => {})

    // Salvavidas anti-spinner-infinito: si en 8s no llegaron los datos (conexión
    // colgada o saturada), reintentamos; tras un par de intentos mostramos error.
    const timeout = setTimeout(() => {
      if (!activo || respondio) return
      if (intento < 2) setIntento(n => n + 1)
      else { setError('timeout'); setCargando(false) }
    }, 8000)

    return () => { activo = false; clearTimeout(timeout) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quinielaId, intento])

  // Al volver desde bfcache el navegador ya restauró un ranking válido. Lo
  // conservamos visible y refrescamos en segundo plano; encender otra vez el
  // spinner hacía que Back pareciera mucho más lento que una navegación normal.
  useEffect(() => {
    const onPageShow = (e) => {
      if (e.persisted) cargarDatos({ omitirSiReciente: true }).catch(() => {})
    }
    window.addEventListener('pageshow', onPageShow)
    return () => window.removeEventListener('pageshow', onPageShow)
    // La ruta no cambia mientras esta instancia puede entrar o salir de bfcache.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Polling ESPN
  const fetchLiveData = async (quinielaData) => {
    const partidos = quinielaData?.partidos ?? []
    const conEspn  = partidos.filter(p => p.espnId && p.ligaId)
    if (conEspn.length === 0) return

    const porLiga = {}
    conEspn.forEach(p => {
      if (!porLiga[p.ligaId]) porLiga[p.ligaId] = []
      porLiga[p.ligaId].push(p)
    })
    const getStat = (stats, name) => stats?.find(s => s.name === name)?.displayValue ?? '-'
    const nuevos = {}
    const nuevosStats = {}
    const nuevosEventos = {}
    const nuevosPenales = {}
    const penaltyMatches = []   // {key, evId, liga, homeId, awayId} para traer la tanda completa
    const idsCorregidos = []
    const ligasFallidas = []
    // ESPN agrupa los eventos por fecha en hora del Este de EE.UU. Un partido que
    // arrancó tarde (ej. 10pm CDMX = 11pm ET) puede seguir "en vivo" pero ESPN ya
    // lo reporta bajo el día anterior. Pedimos un rango de 3 días (ayer-mañana)
    // para no perder esos partidos por el corte de fecha.
    const hoyDate    = new Date()
    const ayerDate   = new Date(hoyDate.getTime() - 24 * 60 * 60 * 1000)
    const mananaDate = new Date(hoyDate.getTime() + 24 * 60 * 60 * 1000)

    for (const [liga, ps] of Object.entries(porLiga)) {
      try {
        const events = await fetchEventosScoreboard(liga, ayerDate, mananaDate)
        ps.forEach(p => {
          let ev = events.find(e => e.id === p.espnId)
          if (!ev) {
            // ESPN reasignó el ID del evento (reprogramación, cambio de sede, etc.).
            // Buscamos por nombres de equipos + mismo día; si hay un único candidato
            // lo usamos para el marcador en vivo y corregimos el espnId guardado.
            ev = findEventByTeamsAndDate(events, p.local, p.visitante, p.hora)
            if (!ev) return
            idsCorregidos.push({ idx: partidos.indexOf(p), nuevoId: ev.id })
          }
          const { home, away, tienePenales, live } = marcadorDeEvento(ev)
          const state = live.state
          nuevos[p.espnId] = live
          if (live.cancelado) return
          if (tienePenales) {
            penaltyMatches.push({
              key: p.espnId, evId: ev.id, liga,
              homeId: home?.team?.id, awayId: away?.team?.id,
            })
          }
          nuevosStats[p.espnId] = {
            state,
            home: {
              nombre:       home?.team?.displayName ?? p.local,
              logo:         home?.team?.logo ?? '',
              posesion:     getStat(home?.statistics, 'possessionPct'),
              tirosArco:    getStat(home?.statistics, 'shotsOnTarget'),
              tirosTotales: getStat(home?.statistics, 'totalShots'),
              corners:      getStat(home?.statistics, 'wonCorners'),
              faltas:       getStat(home?.statistics, 'foulsCommitted'),
              atajadas:       getStat(home?.statistics, 'saves'),
              fuerasJuego:    getStat(home?.statistics, 'offsides'),
              pasesAcertados: getStat(home?.statistics, 'accuratePasses'),
              pasesTotales:   getStat(home?.statistics, 'totalPasses'),
              amarillas:      getStat(home?.statistics, 'yellowCards'),
              rojas:          getStat(home?.statistics, 'redCards'),
              entradas:       getStat(home?.statistics, 'totalTackles'),
              intercepciones: getStat(home?.statistics, 'interceptions'),
              despejes:       getStat(home?.statistics, 'totalClearance'),
            },
            away: {
              nombre:       away?.team?.displayName ?? p.visitante,
              logo:         away?.team?.logo ?? '',
              posesion:     getStat(away?.statistics, 'possessionPct'),
              tirosArco:    getStat(away?.statistics, 'shotsOnTarget'),
              tirosTotales: getStat(away?.statistics, 'totalShots'),
              corners:      getStat(away?.statistics, 'wonCorners'),
              faltas:       getStat(away?.statistics, 'foulsCommitted'),
              atajadas:       getStat(away?.statistics, 'saves'),
              fuerasJuego:    getStat(away?.statistics, 'offsides'),
              pasesAcertados: getStat(away?.statistics, 'accuratePasses'),
              pasesTotales:   getStat(away?.statistics, 'totalPasses'),
              amarillas:      getStat(away?.statistics, 'yellowCards'),
              rojas:          getStat(away?.statistics, 'redCards'),
              entradas:       getStat(away?.statistics, 'totalTackles'),
              intercepciones: getStat(away?.statistics, 'interceptions'),
              despejes:       getStat(away?.statistics, 'totalClearance'),
            },
          }
          // Eventos del partido (goles, tarjetas, cambios). ESPN los entrega
          // en orden cronológico; los mostramos todos (recientes arriba en la tabla).
          const detalles = ev.competitions?.[0]?.details ?? []
          const eventos = detalles.map(dt => {
            const teamId = dt.team?.id
            const lado = teamId === home?.team?.id ? 'home' : teamId === away?.team?.id ? 'away' : null
            const atletas = dt.athletesInvolved ?? []
            const nombreAtleta = atleta => atleta?.shortName || atleta?.displayName || ''
            const jugador = nombreAtleta(atletas[0])
            let tipo = 'default'
            if (dt.scoringPlay) tipo = 'goal'
            else if (dt.redCard) tipo = 'red-card'
            else if (dt.yellowCard) tipo = 'yellow-card'
            else if (/substitution/i.test(dt.type?.text || '')) tipo = 'substitution'
            // Penales de la tanda: vienen con `shootout: true`. Los separamos
            // para no confundirlos con goles del partido (scoringPlay = anotado).
            return {
              tipo,
              minuto: dt.clock?.displayValue || '',
              lado,
              jugador,
              ...(tipo === 'substitution' && jugador ? { entra: jugador } : {}),
              ...(tipo === 'substitution' && nombreAtleta(atletas[1]) ? { sale: nombreAtleta(atletas[1]) } : {}),
              ownGoal: !!dt.ownGoal,
              penalShootout: !!dt.shootout,
              anotado: !!dt.scoringPlay,
            }
          })
          if (eventos.length > 0) nuevosEventos[p.espnId] = eventos
        })
      } catch (err) {
        ligasFallidas.push(liga)
        console.warn(`ESPN scoreboard falló para ${liga}:`, err?.message ?? err)
      }
    }

    // Respaldo por ficha individual. El scoreboard es una lista por fechas y a
    // veces no trae un partido que sí existe (rango de fechas, recorte de la
    // respuesta, caché de ESPN o un fallo puntual de la petición). Cuando eso
    // pasa el partido se queda sin marcador en vivo hasta que la Cloud Function
    // escribe el resultado final, aunque ESPN lo esté transmitiendo.
    //
    // `summary?event=` se pide por id exacto, así que no depende de nada de lo
    // anterior. Solo lo usamos para los partidos que ya deberían estar rodando
    // y que el scoreboard no devolvió: son pocos y la llamada es barata.
    const sinMarcador = conEspn
      .map(p => ({ p, idx: partidos.indexOf(p) }))
      .filter(({ p, idx }) => !nuevos[p.espnId] &&
        necesitaMarcadorEnVivo(p, idx, quinielaData?.resultados ?? {}))
    await Promise.all(sinMarcador.map(async ({ p }) => {
      try {
        const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${p.ligaId}/summary?event=${p.espnId}`)
        if (!r.ok) throw new Error(`ESPN ${r.status}`)
        const ev = eventoDesdeSummary(await r.json())
        if (!ev) return
        const { home, away, tienePenales, live } = marcadorDeEvento(ev)
        nuevos[p.espnId] = live
        if (!live.cancelado && tienePenales) {
          penaltyMatches.push({
            key: p.espnId, evId: ev.id || p.espnId, liga: p.ligaId,
            homeId: home?.team?.id, awayId: away?.team?.id,
          })
        }
      } catch (err) {
        console.warn(`ESPN summary falló para ${p.espnId}:`, err?.message ?? err)
      }
    }))

    // Tanda de penales completa: el scoreboard solo trae los penales ANOTADOS.
    // Para mostrar también los fallados pedimos el `summary` del partido, que
    // incluye la secuencia con `didScore`. Solo se consulta para los partidos
    // que efectivamente fueron a penales (knockout), así que son pocas llamadas.
    await Promise.all(penaltyMatches.map(async pm => {
      try {
        const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${pm.liga}/summary?event=${pm.evId}`)
        const d = await r.json()
        const so = d.shootout
        if (!Array.isArray(so)) return
        const kicks = []
        so.forEach(entry => {
          const lado = String(entry.id) === String(pm.homeId) ? 'home'
            : String(entry.id) === String(pm.awayId) ? 'away' : null
          ;(entry.shots ?? []).forEach(s => kicks.push({
            lado, jugador: s.player ?? '', anotado: !!s.didScore, orden: s.shotNumber ?? 0,
          }))
        })
        // Ordenamos por ronda y, dentro de la ronda, local antes que visitante.
        kicks.sort((a, b) => (a.orden - b.orden) || (a.lado === 'home' ? -1 : 1))
        if (kicks.length > 0) nuevosPenales[pm.key] = kicks
      } catch { /* silencioso */ }
    }))

    setLiveScores(prev => ({ ...prev, ...nuevos }))
    setLiveStats(prev => ({ ...prev, ...nuevosStats }))
    setLiveEventos(prev => ({ ...prev, ...nuevosEventos }))
    setLivePenales(prev => ({ ...prev, ...nuevosPenales }))
    // Si TODAS las ligas fallaron no actualizamos el sello: "Actualizado 20:30"
    // con datos de hace media hora es peor que no decir nada.
    if (ligasFallidas.length < Object.keys(porLiga).length) setUltimaAct(new Date())

    if (idsCorregidos.length > 0) {
      try {
        const nuevosPartidos = partidos.map((p, i) => {
          const fix = idsCorregidos.find(c => c.idx === i)
          return fix ? { ...p, espnId: fix.nuevoId } : p
        })
        await updateDoc(doc(db, 'quinielas', quinielaData.id), { partidos: nuevosPartidos })
      } catch { /* silencioso */ }
    }

    if (
      conEspn.length > 0 &&
      !quinielaData.finalizada &&
      conEspn.every(p => {
        const live = nuevos[p.espnId]
        return live?.cancelado || (live?.state === 'post' && !live?.noFinal)
      })
    ) {
      try { await updateDoc(doc(db, 'quinielas', quinielaData.id), { finalizada: true }) }
      catch { /* silencioso */ }
    }
  }

  useEffect(() => {
    if (!quiniela) return
    const conEspn = (quiniela.partidos ?? []).filter(p => p.espnId && p.ligaId)
    if (conEspn.length === 0) return

    // Polling 60s, pausa cuando la pestaña no está visible
    // (ahorro de ancho de banda + cuota ESPN cuando hay muchos clientes abiertos)
    let interval = null
    const tick = () => {
      cargarDatos({ omitirSiReciente: true }).catch(() => {})
      fetchLiveData(quiniela)
    }
    const start = () => {
      if (interval) return
      tick()
      interval = setInterval(tick, 60000)
    }
    const stop = () => {
      if (!interval) return
      clearInterval(interval)
      interval = null
    }
    const onVisibility = () => {
      if (document.hidden) stop()
      else start()
    }

    if (!document.hidden) start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quiniela?.id])

  // Las reacciones solo se muestran en partidos terminados. Se refrescan aparte
  // cada 2 minutos para no añadir una consulta a cada polling de marcadores.
  useEffect(() => {
    if (!quinielaId) return
    let activo = true
    let interval = null
    const cargarReacciones = async () => {
      try {
        const snap = await getDocs(collection(db, 'quinielas', quinielaId, 'reacciones'))
        if (!activo) return
        const porPartido = {}
        snap.docs.forEach(d => { porPartido[d.id] = d.data() })
        setReacciones(porPartido)
      } catch { /* las reacciones no deben bloquear el ranking */ }
    }
    const iniciar = () => {
      if (interval || document.hidden) return
      cargarReacciones()
      interval = setInterval(cargarReacciones, 2 * 60 * 1000)
    }
    const detener = () => {
      if (!interval) return
      clearInterval(interval)
      interval = null
    }
    const alCambiarVisibilidad = () => document.hidden ? detener() : iniciar()
    iniciar()
    document.addEventListener('visibilitychange', alCambiarVisibilidad)
    return () => {
      activo = false
      detener()
      document.removeEventListener('visibilitychange', alCambiarVisibilidad)
    }
  }, [quinielaId])

  // Tracking: ranking visto
  useEffect(() => {
    if (quinielaId) {
      track('ranking_visto', { quinielaId })
      registrarVisita()
      registrarVisitaQuiniela(quinielaId)
    }
  }, [quinielaId])

  // Analítica: espectadores mientras un partido está EN VIVO
  // Cuando un partido marca state==='in', registramos al espectador una vez
  // por sesión y partido (la función ya hace ese control internamente).
  useEffect(() => {
    if (!quinielaId) return
    Object.entries(liveScores).forEach(([espnId, l]) => {
      if (l?.state === 'in') registrarEnVivo(quinielaId, espnId)
    })
  }, [quinielaId, liveScores])

  // Detectar si este dispositivo ya envió predicción
  // (para esconder el CTA de "Entrar a la quiniela")
  const [yaEnvió, setYaEnvió] = useState(false)
  useEffect(() => {
    if (!quinielaId) return
    try {
      const flag = localStorage.getItem(`quiniela-${quinielaId}-enviada`)
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setYaEnvió(!!flag)
    } catch { /* localStorage no disponible */ }
  }, [quinielaId])

  // Actualiza el texto de urgencia cada minuto y retira la tarjeta al cerrar.
  // CuentaRegresiva actualiza los números de forma independiente cada segundo.
  const [ahoraCierre, setAhoraCierre] = useState(() => Date.now())
  useEffect(() => {
    if (!quiniela?.cierre || quinielaCerrada(quiniela)) return
    const cierre = cierreToDate(quiniela.cierre)?.getTime()
    if (!Number.isFinite(cierre)) return
    let timer
    const programar = () => {
      const restante = cierre - Date.now()
      timer = setTimeout(() => {
        const ahora = Date.now()
        setAhoraCierre(ahora)
        if (ahora < cierre) programar()
      }, Math.max(0, Math.min(restante, 60 * 1000)))
    }
    programar()
    return () => clearTimeout(timer)
  }, [quiniela])

  const handleRefresh = async () => {
    if (actualizando || !quiniela) return
    setActualizando(true)
    try { await Promise.all([cargarDatos().catch(() => {}), fetchLiveData(quiniela)]) }
    finally { setActualizando(false) }
  }
  const backHref = vieneDeAdmin ? '/admin' : '/'
  const backLabel = vieneDeAdmin ? 'Volver al panel admin' : 'Volver'
  // Back = pantalla previa cuando hay historial; si se llegó por link directo,
  // cae al destino fijo (panel admin si viene de ahí, si no Home).
  const handleBack = (e) => {
    if (window.history.length <= 1) return
    e.preventDefault()
    window.history.back()
  }

  // Render estados
  if (cargando) return (
    <EstadoCarga
      texto="Cargando ranking…"
      backHref={backHref}
      onBack={handleBack}
      mobileFallback={<div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', color: 'var(--muted)', fontSize: 14 }}>Cargando ranking…</div>}
    />
  )
  if (error || !quiniela) {
    const esConexion = error === 'timeout' || error === 'error'
    const reintentar = () => { setError(null); setCargando(true); setIntento(n => n + 1) }
    const mobileFallback = (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: '5rem 1.5rem', color: 'var(--muted)' }}>
      <div style={{ maxWidth: 360 }}>
        <div style={{ display: 'inline-flex', color: 'var(--yellow)', marginBottom: 20 }}>
          <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M10.4 3.1 2.4 17a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3l-8-13.9a2 2 0 0 0-3.4 0Z" />
            <path d="M12 8v5" />
            <path d="M12 17h.01" />
          </svg>
        </div>
        <p style={{ fontSize: 18, fontWeight: 600, color: 'var(--text)', marginBottom: 8 }}>No se pudo cargar el ranking</p>
        {error === 'timeout' && (
          <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 24, lineHeight: 1.5 }}>
            La conexión está tardando más de lo normal. Revisa tu internet e inténtalo de nuevo.
          </p>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: error === 'timeout' ? 0 : 24 }}>
          {(error === 'timeout' || error === 'error') && (
            <button onClick={reintentar} style={{
              padding: '11px 24px', borderRadius: 'var(--radius-md)', border: 'none', cursor: 'pointer',
              background: 'linear-gradient(135deg, var(--green), var(--green-light))',
              color: '#07120A', fontWeight: 800, fontSize: 14,
              boxShadow: 'var(--shadow-green)', letterSpacing: 0.2,
            }}>
              ↻ Reintentar
            </button>
          )}
          <Link to={backHref} onClick={handleBack} style={{
            display: 'inline-block', padding: '11px 24px', borderRadius: 'var(--radius-md)',
            background: (error === 'timeout' || error === 'error') ? 'transparent' : 'linear-gradient(135deg, var(--green), var(--green-light))',
            color: (error === 'timeout' || error === 'error') ? 'var(--muted)' : '#07120A',
            fontWeight: 800, fontSize: 14, textDecoration: 'none',
            boxShadow: (error === 'timeout' || error === 'error') ? 'none' : 'var(--shadow-green)', letterSpacing: 0.2,
          }}>
            ← {vieneDeAdmin ? 'Volver al panel' : 'Ver quinielas activas'}
          </Link>
        </div>
      </div>
    </div>
    )
    return (
      <EstadoPantalla
        tono={esConexion ? 'error' : 'warning'}
        icono={esConexion ? 'refresh' : 'info'}
        titulo={esConexion ? 'No se pudo cargar' : 'No se pudo cargar el ranking'}
        copia={esConexion
          ? 'La conexión está tardando más de lo normal. Revisa tu internet e inténtalo de nuevo.'
          : 'El enlace no corresponde a un ranking disponible. Revisa que esté completo o vuelve a las quinielas activas.'}
        backHref={backHref}
        onBack={handleBack}
        acciones={esConexion ? <><BotonEstado principal icono="refresh" onClick={reintentar}>Reintentar</BotonEstado><BotonEstado href={backHref} onClick={handleBack}>Volver</BotonEstado></> : <BotonEstado principal href={backHref} onClick={handleBack}>{vieneDeAdmin ? 'Volver al panel' : 'Ver quinielas activas'}</BotonEstado>}
        pie={esConexion && intento >= 1 ? <span>Segundo intento fallido. <a href={waLink(MENSAJES_WA.soporte)} target="_blank" rel="noreferrer">Contactar a soporte</a></span> : null}
        mobileFallback={mobileFallback}
      />
    )
  }

  const partidos   = quiniela.partidos ?? []
  const resultados = quiniela.resultados ?? {}
  const partidosJugados = partidos.filter((partido, i) => {
    const resultado = resultados[i] ?? resultados[String(i)]
    const live = partido.espnId ? liveScores[partido.espnId] : null
    return resultado?.cancelado ||
      getResultado(resultado) !== null ||
      live?.cancelado ||
      (live?.state === 'post' && !live?.noFinal)
  }).length
  const enVivo     = Object.values(liveScores).some(l => l.state === 'in')
  const hayPartidosActualizables = partidos.some(p => p.espnId && p.ligaId)
  // Finalizada: nada en vivo y todos los partidos ya con resultado o cancelados.
  // En ese estado no hay nada que "actualizar".
  const finalizada = quinielaFinalizada(quiniela) || (partidos.length > 0 && !enVivo && partidos.every((_, i) => {
    const r = resultados[i] ?? resultados[String(i)]
    const partido = partidos[i]
    const live = partido?.espnId ? liveScores[partido.espnId] : null
    return r?.cancelado ||
      getResultado(r) !== null ||
      live?.cancelado ||
      (live?.state === 'post' && !live?.noFinal)
  }))
  const mostrarControlesActualizacion = hayPartidosActualizables && quinielaCerrada(quiniela) && !finalizada

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', position: 'relative', zIndex: 0, display: 'flex', flexDirection: 'column' }}>
      <div className="ranking-bg-fade" aria-hidden="true" />
      {/* Hero */}
      <div className="hero-pad ranking-hero-pad" style={{ color: 'var(--text)' }}>
        <div className="ranking-hero-inner" style={{ maxWidth: 'var(--ranking-max-width, 480px)', margin: '0 auto' }}>
          <div className="ranking-brand-row" style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 'var(--ranking-brand-margin-bottom, 16px)' }}>
            <Link to={backHref} onClick={handleBack} className="app-back-button" aria-label={backLabel} title={backLabel}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M19 12H5" />
                <path d="m12 19-7-7 7-7" />
              </svg>
            </Link>
            <Link to="/" className="ranking-brand-link" aria-label="QuinielApp Ranking">
              <BrandMark size={22} />
              <span className="ranking-brand-name">
                Quiniel<span style={{ color: 'var(--green)' }}>App</span>
              </span>
              <span className="ranking-brand-dot" aria-hidden="true" />
              <span className="ranking-brand-label">Ranking</span>
            </Link>
          </div>
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 'var(--ranking-title-size, 24px)', fontWeight: 700, lineHeight: 1.2, marginBottom: 'var(--ranking-title-margin-bottom, 10px)', letterSpacing: '-0.01em' }}>{quiniela.nombre}</h1>
          <div className="ranking-hero-badges" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span
              className="ranking-viewers-badge"
              aria-label={`${espectadoresRanking} ${espectadoresRanking === 1 ? 'persona viendo el ranking' : 'personas viendo el ranking'}`}
              title={`${espectadoresRanking} ${espectadoresRanking === 1 ? 'persona viendo el ranking' : 'personas viendo el ranking'}`}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              {espectadoresRanking}
            </span>
            {enVivo && (
              <span style={{
                display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 10.5, fontWeight: 600,
                padding: '3px 9px', borderRadius: 'var(--radius-full)',
                background: 'var(--red-bg-strong)', border: '1px solid var(--red)',
              }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#FCA5A5', display: 'inline-block', animation: 'pulse-dot 1.2s ease-in-out infinite' }} />
                EN VIVO
              </span>
            )}
            {quiniela.temporadaId && (
              <Link
                to={`/temporada/${quiniela.temporadaId}?q=${quinielaId}`}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 'var(--radius-full)',
                  background: 'var(--neutral-bg)', color: 'var(--green-light)',
                  border: '1px solid var(--green)', letterSpacing: 0.2, textDecoration: 'none',
                }}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M8 21h8" /><path d="M12 17v4" />
                  <path d="M7 4h10v5a5 5 0 0 1-10 0V4Z" />
                  <path d="M7 6H4v1a3 3 0 0 0 3 3" /><path d="M17 6h3v1a3 3 0 0 1-3 3" />
                </svg>
                Tabla de temporada →
              </Link>
            )}
          </div>
          {mostrarControlesActualizacion && (
            <div className="ranking-hero-controls">
              {ultimaAct && (
                <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                  Actualizado {ultimaAct.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
              <button
                type="button"
                onClick={handleRefresh}
                disabled={actualizando}
                aria-label="Actualizar resultados"
                className={`ranking-round-action${actualizando ? ' is-active' : ''}`}
                style={{ cursor: actualizando ? 'not-allowed' : 'pointer' }}
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  style={{ animation: actualizando ? 'refresh-spin 0.95s linear infinite' : 'none' }}
                >
                  <path d="M21 12a9 9 0 1 1-2.6-6.4" />
                  <path d="M21 4v6h-6" />
                </svg>
              </button>
              <button
                type="button"
                onClick={() => setMostrarReglas(true)}
                className="ranking-round-action"
                aria-label="Ver reglas"
                title="Ver reglas"
              >
                ?
              </button>
            </div>
          )}
          <div className="ranking-hero-stepper">
            <ProgresoPasos
              etapa={finalizada ? 'final' : quinielaCerrada(quiniela) ? 'enjuego' : 'abierta'}
              animarActivo
              participantes={predicciones.length}
              partidosJugados={partidosJugados}
              partidosTotales={partidos.length}
            />
          </div>
        </div>
      </div>

      <div className="ranking-content" style={{ width: '100%', maxWidth: 'var(--ranking-max-width, 480px)', margin: '0 auto', padding: 'var(--ranking-content-padding, 1.25rem 1rem 6px)', paddingTop: 'calc(var(--ranking-section-gap, 16px) + 8px)', flex: '1 0 auto', display: 'flex', flexDirection: 'column' }}>
        {!quinielaCerrada(quiniela) && (() => {
          const cierre = cierreToDate(quiniela.cierre)
          const ms = cierre ? cierre.getTime() - ahoraCierre : Number.NaN
          if (ms <= 0 || (yaEnvió && !cierre)) return null
          if (yaEnvió) {
            return (
              <div className="ranking-entry-confirmed">
                <span className="ranking-entry-confirmed-label">
                  Pronóstico enviado
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                    strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m5 12 4 4L19 6" />
                  </svg>
                </span>
                <CuentaRegresiva cierre={quiniela.cierre} umbralHoras={24 * 365} variante="linea" mostrarIcono={false} />
              </div>
            )
          }
          const nivel = nivelUrgenciaCierre(ms) ?? 'normal'
          const border = nivel === 'normal' ? 'var(--green)' : nivel === 'proximo' ? 'var(--yellow)' : 'var(--red)'
          const ultimosMinutos = nivel === 'critico' || nivel === 'parpadeo'
          const invitacion = 'Regístrate antes del cierre para participar.'
          return (
            <div className={`ranking-entry-card is-${nivel}`} style={{
              background: 'linear-gradient(135deg, rgba(21,31,50,0.98), rgba(15,23,42,0.96))',
              borderRadius: 'var(--radius-lg)',
              padding: 'var(--ranking-entry-card-padding, 16px)', marginBottom: 'var(--ranking-section-gap, 16px)',
              border: `1.5px solid ${border}`, boxShadow: 'var(--shadow-md)',
            }}>
              <CuentaRegresiva cierre={quiniela.cierre} umbralHoras={24 * 365} prefijo="Cierra en" variante="panel" />
              <p className="ranking-entry-copy-mobile" style={{ fontSize: 'var(--ranking-entry-text-size, 12px)', color: 'var(--muted)', lineHeight: 1.5, marginTop: 'var(--ranking-entry-text-margin-top, 12px)', marginBottom: 'var(--ranking-entry-text-margin-bottom, 14px)' }}>
                {invitacion}
              </p>
              <div className="ranking-entry-copy-desktop">
                <p>{ultimosMinutos ? 'Últimos minutos para registrarte.' : invitacion}</p>
                <p>{formatCierreRegistro(quiniela.cierre)}</p>
              </div>
              <Link
                className="ranking-entry-cta"
                to={`/quiniela/${quinielaId}`}
                style={{
                  position: 'relative', overflow: 'hidden',
                  display: 'block', width: '100%', textAlign: 'center',
                  padding: 'var(--ranking-entry-button-padding, 13px 16px)', borderRadius: 'var(--radius-md)',
                  background: 'linear-gradient(135deg, #22C55E 0%, #4ADE80 52%, #20B85A 100%)',
                  color: '#07120A', fontWeight: 800, fontSize: 'var(--ranking-entry-button-size, 14px)', textDecoration: 'none',
                  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.18), inset 0 -1px 2px rgba(6,78,39,0.14), var(--shadow-green)',
                  letterSpacing: 0.2,
                }}
              >
                <span aria-hidden="true" style={{
                  position: 'absolute', inset: '-20% -35%', pointerEvents: 'none',
                  background: 'linear-gradient(115deg, transparent 36%, rgba(255,255,255,0.20) 46%, rgba(255,255,255,0.48) 50%, rgba(255,255,255,0.18) 56%, transparent 66%)',
                  animation: 'cta-button-shine 9.5s ease-in-out infinite',
                }} />
                <span style={{ position: 'relative' }}>Entrar a la quiniela →</span>
              </Link>
            </div>
          )
        })()}
        <RankingTable quiniela={quiniela} predicciones={predicciones} liveScores={liveScores} liveStats={liveStats} liveEventos={liveEventos} livePenales={livePenales} reacciones={reacciones} />
        <div className="app-footer-slot">
          <Footer maxWidth="var(--ranking-max-width, 480px)" />
        </div>
      </div>
      {mostrarReglas && <RankingRulesModal onClose={() => setMostrarReglas(false)} />}
    </div>
  )
}

function rankingViewerId() {
  const key = 'quinielapp-ranking-viewer-id'
  try {
    const existente = localStorage.getItem(key)
    if (existente) return existente
    const nuevo = globalThis.crypto?.randomUUID?.() ??
      `${Date.now()}-${Math.random().toString(36).slice(2)}`
    localStorage.setItem(key, nuevo)
    return nuevo
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`
  }
}

function useRankingPresence(quinielaId) {
  const [conteo, setConteo] = useState(0)

  useEffect(() => {
    if (!quinielaId) return
    let activo = true
    let interval = null
    const viewerId = rankingViewerId()
    const activosRef = collection(db, 'quinielas', quinielaId, 'rankingActivos')
    const miRef = doc(activosRef, viewerId)

    const tick = async () => {
      try {
        const ahora = Date.now()
        await setDoc(miRef, {
          ultimaActividad: serverTimestamp(),
          expira: Timestamp.fromMillis(ahora + 5 * 60 * 1000),
        })
        const desde = Timestamp.fromMillis(ahora - 250 * 1000)
        const snap = await getCountFromServer(query(activosRef, where('ultimaActividad', '>=', desde)))
        if (activo) setConteo(snap.data().count)
      } catch {
        // El ranking sigue disponible aunque el contador no responda.
      }
    }
    const iniciar = () => {
      if (interval || document.hidden) return
      tick()
      interval = setInterval(tick, 2 * 60 * 1000)
    }
    const detener = () => {
      if (!interval) return
      clearInterval(interval)
      interval = null
    }
    const alCambiarVisibilidad = () => document.hidden ? detener() : iniciar()

    iniciar()
    document.addEventListener('visibilitychange', alCambiarVisibilidad)
    return () => {
      activo = false
      detener()
      document.removeEventListener('visibilitychange', alCambiarVisibilidad)
    }
  }, [quinielaId])

  return conteo
}

function RankingRulesModal({ onClose }) {
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div className="ranking-rules-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <section className="ranking-rules-modal" role="dialog" aria-modal="true" aria-labelledby="ranking-rules-title">
        <div className="ranking-rules-title-row">
          <span className="ranking-rules-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 3h9a2 2 0 0 1 2 2v16H7a3 3 0 0 1-3-3V7a4 4 0 0 1 4-4Z" />
              <path d="M7 17h12" />
              <path d="M8 7h6" />
              <path d="M8 11h5" />
            </svg>
          </span>
          <h2 id="ranking-rules-title">Cómo se juega</h2>
          <button type="button" className="ranking-rules-close" onClick={onClose} aria-label="Cerrar reglas">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </div>

        <div className="ranking-rules-section">
          <p className="ranking-rules-kicker">Puntos por partido</p>
          <div className="ranking-rules-list">
            <div className="ranking-rule-row is-exact">
              <span className="ranking-rule-points">+3</span>
              <p><strong>Resultado exacto:</strong> atinaste el marcador completo.</p>
            </div>
            <div className="ranking-rule-row is-winner">
              <span className="ranking-rule-points">+1</span>
              <p><strong>Ganador correcto:</strong> atinaste quién gana (o el empate).</p>
            </div>
            <div className="ranking-rule-row">
              <span className="ranking-rule-points is-zero">0</span>
              <p><strong>Fallo:</strong> no coincidió el ganador.</p>
            </div>
          </div>
        </div>

        <div className="ranking-rules-section">
          <p className="ranking-rules-kicker">Premios</p>
          <div className="ranking-rules-prize">
            <span aria-hidden="true">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <path d="M8 21h8" />
                <path d="M12 17v4" />
                <path d="M7 4h10v5a5 5 0 0 1-10 0V4Z" />
                <path d="M7 6H4v1a3 3 0 0 0 3 3" />
                <path d="M17 6h3v1a3 3 0 0 1-3 3" />
              </svg>
            </span>
            <p>
              <strong>El bote</strong> se reparte en partes iguales entre quienes terminen en <strong>1er lugar</strong>.
              Si hay empate, el premio se divide entre todos los líderes.
            </p>
          </div>
        </div>

        <button type="button" className="ranking-rules-confirm" onClick={onClose}>
          Entendido
        </button>
      </section>
    </div>
  )
}
