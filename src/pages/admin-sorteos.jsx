import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { onAuthStateChanged } from 'firebase/auth'
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { auth, db, functions } from '../firebase'
import { useDialog } from '../components/Dialogs'
import { AdminCustomSelect } from '../components/AdminCustomSelect'
import { MesPicker } from '../components/FechaHoraPicker'
import { EquipoSorteo, MarcoSorteo, ResultadosSorteo } from '../components/SorteoLiguilla'
import { LIGAS_ESPN } from '../utils/ligasESPN'
import { RONDAS_SORTEO, RONDA_SORTEO_DEFAULT } from '../../functions/rondasSorteo.js'
import { bolsaSorteo, fechaSorteo, importarRondaSorteo, mesSorteo, nombreRondaSorteo } from '../utils/sorteoLiguilla'
import { formatearMXN } from '../utils/premios'

const gestionarSorteo = httpsCallable(functions, 'gestionarSorteoLiguilla')
const ESTADOS = { borrador: 'Borrador', preparado: 'Listo para sortear', publicado: 'Publicado' }

const OPCIONES_RONDA = RONDAS_SORTEO.map(opcion => ({
  value: opcion.cupos, label: `${opcion.nombre} · ${opcion.cupos} equipos`,
}))
const OPCIONES_COMPETENCIA = LIGAS_ESPN.map(item => ({ value: item.id, label: item.nombre }))

function CampoSelectSorteo({ id, etiqueta, ...props }) {
  return (
    <div className="sorteo-field">
      <label htmlFor={id}>{etiqueta}</label>
      <AdminCustomSelect id={id} {...props} />
    </div>
  )
}

function importeCentavos(importe) {
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(importe.trim())) return 0
  return Math.round(Number(importe.replace(',', '.')) * 100)
}

function EquiposRonda({ ronda, seleccionado, onRonda, onChange, ocupado }) {
  const [liga, setLiga] = useState(seleccionado?.ligaId ?? 'mex.1')
  const [mes, setMes] = useState(() => mesSorteo(seleccionado?.inicio ?? Date.now()))
  const [ediciones, setEdiciones] = useState([])
  const [estado, setEstado] = useState('')
  const [cargando, setCargando] = useState(false)

  const buscar = async () => {
    setCargando(true)
    setEstado('')
    setEdiciones([])
    try {
      const encontrados = await importarRondaSorteo(liga, mes, ronda)
      setEdiciones(encontrados)
      if (encontrados.length === 1) onChange(encontrados[0])
      if (!encontrados.length) setEstado(`ESPN aún no muestra los ${ronda} equipos confirmados de esa ronda para el mes seleccionado.`)
    } catch {
      setEstado('No se pudo consultar el calendario de ESPN. Intenta de nuevo.')
    } finally {
      setCargando(false)
    }
  }

  return (
    <section className="sorteo-card">
      <h2>Equipos del sorteo</h2>
      <div className="sorteo-form-grid sorteo-ronda-grid">
        <CampoSelectSorteo id="sorteo-ronda" etiqueta="Ronda de inicio" value={ronda}
          opciones={OPCIONES_RONDA} disabled={cargando || ocupado} onChange={valor => {
            onRonda(valor)
            setEdiciones([])
            setEstado('')
          }} />
        <CampoSelectSorteo id="sorteo-competencia" etiqueta="Competencia" value={liga}
          opciones={OPCIONES_COMPETENCIA} onChange={setLiga} disabled={cargando || ocupado} />
        <div className="sorteo-field">
          <label htmlFor="sorteo-mes">Mes en que inicia la ronda</label>
          <MesPicker id="sorteo-mes" value={mes} onChange={setMes} disabled={cargando || ocupado} />
        </div>
      </div>
      <button className="sorteo-button" type="button" onClick={buscar} disabled={!mes || cargando || ocupado}>
        {cargando ? 'Consultando ESPN…' : 'Buscar equipos en ESPN'}
      </button>
      {estado && <p role="status" className="sorteo-muted">{estado}</p>}
      {ediciones.length > 1 && (
        <CampoSelectSorteo id="sorteo-edicion" etiqueta="Elige la edición" placeholder="Selecciona la edición"
          value={ediciones.findIndex(x => x.inicio === seleccionado?.inicio && x.ligaId === seleccionado?.ligaId)}
          opciones={ediciones.map((torneo, i) => ({ value: i, label: `${torneo.fase} · ${fechaSorteo(torneo.inicio)}` }))}
          onChange={i => onChange(ediciones[i])} disabled={ocupado} />
      )}
      {seleccionado && (
        <>
          <p className="sorteo-muted" aria-live="polite">{nombreRondaSorteo(seleccionado.ronda ?? ronda)} · {seleccionado.fase} · Inicio el {fechaSorteo(seleccionado.inicio)}</p>
          <ul className="sorteo-equipos">
            {seleccionado.equipos.map(equipo => <li key={equipo.id}><EquipoSorteo equipo={equipo} /></li>)}
          </ul>
        </>
      )}
    </section>
  )
}

function BorradorSorteo({ sorteo, guardar, ocupado, disponible = true }) {
  const [nombre, setNombre] = useState(sorteo?.nombre ?? '')
  const [importe, setImporte] = useState(sorteo ? String(sorteo.cuotaCentavos / 100) : '100')
  const [{ ronda, torneo }, setRonda] = useState(() => ({
    ronda: sorteo?.ronda ?? RONDA_SORTEO_DEFAULT, torneo: sorteo?.torneo ?? null,
  }))
  const [ahora] = useState(Date.now)
  const [registro, setRegistro] = useState(() => Array.from({ length: RONDA_SORTEO_DEFAULT }, (_, i) =>
    sorteo?.jugadores[i] ?? { nombre: '', pagado: false }))
  const jugadores = registro.slice(0, ronda)
  const cuotaCentavos = importeCentavos(importe)
  const confirmados = jugadores.filter(jugador => jugador.nombre.trim() && jugador.pagado).length
  const borrador = { nombre, ronda, cuotaCentavos, torneo, jugadores }
  const basico = nombre.trim().length >= 2 && cuotaCentavos > 0
  const comenzo = torneo && Date.parse(torneo.inicio) <= ahora

  const cambiarJugador = (indice, cambios) => setRegistro(prev =>
    prev.map((jugador, i) => i === indice ? { ...jugador, ...cambios } : jugador))

  return (
    <>
      <header className="sorteo-header">
        <p>Panel de organizadores</p>
        <h1>{sorteo ? 'Editar sorteo' : 'Nuevo Sorteo de Liguilla'}</h1>
      </header>
      <section className="sorteo-card">
        <h2>Datos del sorteo</h2>
        <div className="sorteo-form-grid">
          <label>Nombre
            <input value={nombre} onChange={e => setNombre(e.target.value)} maxLength={80} placeholder="Ej. Liguilla Clausura" />
          </label>
          <label>Cuota por persona (MXN)
            <input value={importe} onChange={e => setImporte(e.target.value)} inputMode="decimal" maxLength={12} />
          </label>
        </div>
        <p className="sorteo-muted">Bolsa del campeón con {ronda} participantes <strong>{formatearMXN(cuotaCentavos * ronda / 100)}</strong></p>
      </section>
      <EquiposRonda ronda={ronda} seleccionado={torneo} ocupado={ocupado}
        onRonda={ronda => setRonda({ ronda, torneo: null })}
        onChange={torneo => setRonda(prev => prev.ronda === torneo.ronda ? { ...prev, torneo } : prev)} />
      <section className="sorteo-card">
        <h2>Participantes</h2>
        <p className="sorteo-muted">{confirmados} de {ronda} con cuota confirmada</p>
        <ul className="sorteo-jugadores">
          {jugadores.map((jugador, i) => (
            <li key={i}>
              <label className="sorteo-player-name">
                <span>Jugador {i + 1}</span>
                <input maxLength={60} value={jugador.nombre}
                  onChange={e => cambiarJugador(i, { nombre: e.target.value, pagado: false })} />
              </label>
              <label className="sorteo-check">
                <input type="checkbox" checked={jugador.pagado} disabled={!jugador.nombre.trim()}
                  onChange={e => cambiarJugador(i, { pagado: e.target.checked })} />
                Cuota confirmada
              </label>
            </li>
          ))}
        </ul>
      </section>
      {comenzo && <p className="sorteo-muted">Esta ronda ya comenzó. Elige una edición próxima para sortear.</p>}
      <div className="sorteo-actions">
        <button className="sorteo-button" type="button" disabled={ocupado || !disponible || !basico}
          onClick={() => guardar('guardar', { borrador })}>Guardar borrador</button>
        <button className="sorteo-button is-primary" type="button"
          disabled={ocupado || !disponible || !basico || !torneo || !!comenzo || confirmados !== ronda}
          onClick={() => guardar('preparar', { borrador })}>Cerrar lista de participantes</button>
      </div>
    </>
  )
}

function PrepararAsignaciones({ sorteo, guardar, ocupado }) {
  const [modo, setModo] = useState('papelitos')
  const [asignaciones, setAsignaciones] = useState(() => sorteo.jugadores.map(() => ''))
  const completo = asignaciones.every(Boolean) && new Set(asignaciones).size === sorteo.jugadores.length
  return (
    <>
      <header className="sorteo-header">
        <p>Lista de participantes cerrada · {nombreRondaSorteo(sorteo.ronda)}</p>
        <h1>{sorteo.nombre}</h1>
        <p>{bolsaSorteo(sorteo)} MXN para quien tenga al campeón</p>
      </header>
      <section className="sorteo-card">
        <h2>Cómo harás el sorteo</h2>
        <div className="sorteo-modos" aria-label="Método del sorteo">
          <button className="sorteo-button" type="button" aria-pressed={modo === 'papelitos'}
            disabled={ocupado} onClick={() => setModo('papelitos')}>Papelitos en vivo</button>
          <button className="sorteo-button" type="button" aria-pressed={modo === 'automatico'}
            disabled={ocupado} onClick={() => setModo('automatico')}>Sorteo automático</button>
        </div>
        <div>
          <div className={`app-collapsible-panel sorteo-paper-panel${modo === 'papelitos' ? ' is-open' : ''}`} inert={modo !== 'papelitos'}>
            <div>
              <div className="sorteo-mode-content">
                <p className="sorteo-muted">Anota el equipo que salió para cada persona. Revisa las asignaciones antes de publicarlas.</p>
                <ul className="sorteo-manual">
                  {sorteo.jugadores.map((jugador, i) => (
                    <li key={jugador.nombre}>
                      <CampoSelectSorteo id={`sorteo-equipo-${i}`} etiqueta={jugador.nombre}
                        value={asignaciones[i]} placeholder="Selecciona un equipo" disabled={ocupado}
                        opciones={sorteo.torneo.equipos.map(equipo => ({
                          value: equipo.id, label: equipo.nombre,
                          disabled: asignaciones.includes(equipo.id) && asignaciones[i] !== equipo.id,
                        }))}
                        onChange={id => setAsignaciones(prev => prev.map((valor, j) => i === j ? id : valor))} />
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
          <div className={`app-collapsible-panel${modo === 'automatico' ? ' is-open' : ''}`} inert={modo !== 'automatico'}>
            <div>
              <p className="sorteo-mode-content sorteo-muted">QuinielApp asignará un equipo distinto a cada jugador al azar y publicará todas las asignaciones juntas.</p>
            </div>
          </div>
        </div>
        <div className="sorteo-actions">
          <button className="sorteo-button is-primary" type="button"
            disabled={ocupado || (modo === 'papelitos' && !completo)}
            onClick={() => guardar('publicar', { modo, asignaciones })}>
            {modo === 'papelitos' ? 'Publicar asignaciones' : 'Sortear y publicar'}
          </button>
        </div>
      </section>
    </>
  )
}

function GestionarPremio({ sorteo, guardar, ocupado }) {
  const [campeon, setCampeon] = useState(sorteo.campeonId ?? '')
  const { alerta } = useDialog()
  const destino = `/sorteo/${sorteo.id}`
  return (
    <div className="sorteo-gestionar">
      {sorteo.codigoAcceso ? (
        <div className="sorteo-share-code">
          <div>
            <p className="sorteo-muted">Código de acceso</p>
            <code>{sorteo.codigoAcceso}</code>
          </div>
          <button className="sorteo-button" type="button" onClick={async () => {
            try {
              await navigator.clipboard.writeText(sorteo.codigoAcceso)
              await alerta('Código del sorteo copiado.')
            } catch {
              await alerta(`El código del sorteo es ${sorteo.codigoAcceso}.`)
            }
          }}>Copiar código</button>
        </div>
      ) : (
        <button className="sorteo-button" type="button" disabled={ocupado}
          onClick={() => guardar('codigo')}>Generar código de acceso</button>
      )}
      <div className="sorteo-actions">
        <Link className="sorteo-button" to={destino}>Ver página pública</Link>
        <button className="sorteo-button" type="button" onClick={async () => {
          try {
            await navigator.clipboard.writeText(new URL(destino, window.location.origin).href)
            await alerta('El enlace al sorteo está en el portapapeles.')
          } catch {
            await alerta('Abre la página pública y copia la dirección de la barra del navegador.')
          }
        }}>Copiar enlace</button>
      </div>
      {!sorteo.premioEntregadoEn && (
        <div className="sorteo-form-grid sorteo-campeon">
          <CampoSelectSorteo id="sorteo-campeon" etiqueta="Equipo campeón" value={campeon}
            placeholder="Selecciona el campeón oficial" disabled={ocupado} onChange={setCampeon}
            opciones={sorteo.torneo.equipos.map(equipo => ({ value: equipo.id, label: equipo.nombre }))} />
          <div className="sorteo-actions">
            <button className="sorteo-button" type="button" disabled={!campeon || campeon === sorteo.campeonId || ocupado}
              onClick={() => guardar('campeon', { equipoId: campeon })}>Confirmar campeón</button>
            {sorteo.campeonId && campeon === sorteo.campeonId && (
              <button className="sorteo-button is-primary" type="button" disabled={ocupado}
                onClick={() => guardar('entregar')}>Registrar entrega</button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export default function AdminSorteos() {
  const [usuario, setUsuario] = useState(undefined)
  const [lectura, setLectura] = useState(null)
  const [intento, setIntento] = useState(0)
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState('')
  const idNuevo = useRef(null)
  const [params] = useSearchParams()
  const navegar = useNavigate()
  const { confirmar } = useDialog()

  useEffect(() => onAuthStateChanged(auth, user => setUsuario(user?.uid ?? null)), [])
  useEffect(() => {
    if (!usuario) return
    const consulta = query(collection(db, 'sorteosLiguilla'), where('ownerUid', '==', usuario))
    return onSnapshot(consulta, { includeMetadataChanges: true }, snap => {
      if (snap.metadata.fromCache) return
      const sorteos = snap.docs.map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => b.creadoEn.localeCompare(a.creadoEn))
      setLectura({ usuario, intento, sorteos })
    }, error => setLectura({ usuario, intento, error: error.code || 'unknown' }))
  }, [usuario, intento])

  const resultado = lectura?.usuario === usuario && lectura?.intento === intento ? lectura : null
  const sorteos = resultado?.sorteos
  const disponible = Boolean(sorteos)
  const seleccionado = params.get('id')
  const nuevo = seleccionado === 'nuevo'
  const sorteo = sorteos?.find(item => item.id === seleccionado)
  const avisoLectura = resultado?.error && (
    <div className="sorteo-list-error">
      <p className="sorteo-muted" role="status">
        {resultado.error === 'permission-denied'
          ? 'Firebase todavía no autoriza el acceso a los sorteos. Puedes revisar el formulario mientras se habilita el guardado.'
          : 'No pudimos conectar con Firebase. Reintenta para consultar y guardar sorteos.'}
      </p>
      <button className="sorteo-button" type="button" onClick={() => setIntento(prev => prev + 1)}>Reintentar conexión</button>
    </div>
  )

  const guardar = async (accion, datos = {}) => {
    if (ocupado || !disponible) return
    setOcupado(true)
    setAviso('')
    try {
      const confirmaciones = {
        preparar: ['Cerrar lista de participantes', 'La cuota, los equipos y los lugares quedarán fijos. Después podrás elegir papelitos o sorteo automático.'],
        publicar: ['Publicar el sorteo', datos.modo === 'papelitos'
          ? 'Las asignaciones quedarán visibles y no podrán cambiarse.'
          : 'Se hará un solo sorteo al azar. Las asignaciones se publicarán juntas y no podrán cambiarse.'],
        campeon: ['Confirmar campeón', 'Verifica el resultado oficial de la final. El jugador con este equipo aparecerá como ganador.'],
        entregar: ['Registrar entrega', 'Confirma que ya entregaste la bolsa al ganador.'],
      }
      const dialogo = confirmaciones[accion]
      if (dialogo && !(await confirmar(dialogo[1], { titulo: dialogo[0], confirmar: dialogo[0] }))) return
      if (!sorteo && !idNuevo.current) idNuevo.current = doc(collection(db, 'sorteosLiguilla')).id
      const id = sorteo?.id ?? idNuevo.current
      await gestionarSorteo({ id, revision: sorteo?.revision ?? 0, accion, ...datos })
      if (!sorteo) {
        idNuevo.current = null
        navegar(`/admin/sorteos?id=${id}`, { replace: true })
      }
      setAviso(accion === 'guardar' ? 'Borrador guardado.' : '')
    } catch (error) {
      setAviso(error.code && error.code !== 'functions/internal'
        ? error.message : 'No se pudo guardar el sorteo. Intenta de nuevo.')
    } finally {
      setOcupado(false)
    }
  }

  return (
    <MarcoSorteo volver={seleccionado ? '/admin/sorteos' : '/admin'} etiquetaVolver={seleccionado ? 'Volver a mis sorteos' : 'Volver al panel de administración'}>
      {usuario === undefined ? <p role="status">Cargando sesión…</p>
        : !usuario ? <p className="sorteo-card">Inicia sesión desde el <Link to="/admin">panel de organizadores</Link>.</p>
          : !seleccionado ? (
              <>
                <header className="sorteo-header sorteo-header-actions">
                  <div>
                    <p>Panel de organizadores</p>
                    <h1>Sorteo de Liguilla</h1>
                  </div>
                  <Link className="sorteo-button is-primary" to="?id=nuevo">Nuevo sorteo</Link>
                </header>
                <section className="sorteo-card">
                  <h2>Mis sorteos</h2>
                  {avisoLectura || (!disponible ? <p className="sorteo-muted" role="status">Consultando sorteos…</p>
                    : sorteos.length ? (
                    <ul className="sorteo-list">
                      {sorteos.map(item => (
                        <li key={item.id}>
                          <Link to={`?id=${item.id}`}><strong>{item.nombre}</strong><span>{ESTADOS[item.estado]} →</span></Link>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="sorteo-muted">Todavía no tienes sorteos.</p>)}
                </section>
              </>
            ) : nuevo || sorteo?.estado === 'borrador' ? (
              <>
                {avisoLectura && <section className="sorteo-card">{avisoLectura}</section>}
                <BorradorSorteo key={`${seleccionado}:${sorteo?.revision ?? 0}`}
                  {...{ sorteo, guardar, ocupado, disponible }} />
              </>
            ) : sorteo?.estado === 'preparado' ? (
              <PrepararAsignaciones key={sorteo.id} {...{ sorteo, guardar, ocupado }} />
            ) : sorteo?.estado === 'publicado' ? (
              <ResultadosSorteo key={sorteo.id} sorteo={sorteo}
                acciones={<GestionarPremio key={`${sorteo.id}:${sorteo.campeonId ?? ''}`} {...{ sorteo, guardar, ocupado }} />} />
            ) : <section className="sorteo-card">
              {avisoLectura || <p role="status">{disponible ? 'No se encontró el sorteo.' : 'Consultando sorteo…'}</p>}
            </section>}
      {ocupado && <p role="status" className="sorteo-muted">Procesando…</p>}
      {aviso && <p role="status" className="sorteo-message">{aviso}</p>}
    </MarcoSorteo>
  )
}
