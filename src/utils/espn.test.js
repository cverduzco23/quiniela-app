import { describe, it, expect } from 'vitest'
import { normalizarEquipo, mismoDiaLocal, findEventByTeamsAndDate, clasificarEstadoNoFinalESPN, marcadorDeEvento, eventoDesdeSummary, clavesScoreboard, unirEventos, fetchEventosScoreboard, fetchTablaESPN, indiceGrupoESPN } from './espn'

describe('normalizarEquipo', () => {
  it('quita acentos y baja mayúsculas', () => {
    expect(normalizarEquipo('México')).toBe('mexico')
    expect(normalizarEquipo('KYRGYZ REPUBLIC')).toBe('kyrgyz republic')
  })

  it('colapsa espacios y aplica trim', () => {
    expect(normalizarEquipo('  Real   Madrid  ')).toBe('real madrid')
  })

  it('maneja nulo/undefined sin romper', () => {
    expect(normalizarEquipo(null)).toBe('')
    expect(normalizarEquipo(undefined)).toBe('')
  })
})

describe('mismoDiaLocal', () => {
  it('match cuando el evento UTC cae el mismo día local', () => {
    // 11:30 UTC = 05:30 en México (UTC-6) → mismo día local
    // (Test depende de la TZ del runner. En CI usualmente UTC: 11:30 UTC = 03 jun.
    // En máquina con TZ MX: 05:30 = 03 jun. Ambos coinciden con "2026-06-03".)
    expect(mismoDiaLocal('2026-06-03T11:30Z', '2026-06-03T05:30')).toBe(true)
  })

  it('no match cuando el evento cae otro día', () => {
    expect(mismoDiaLocal('2026-06-04T11:30Z', '2026-06-03T05:30')).toBe(false)
  })

  it('maneja entradas faltantes o inválidas', () => {
    expect(mismoDiaLocal(null, '2026-06-03T05:30')).toBe(false)
    expect(mismoDiaLocal('2026-06-03T11:30Z', null)).toBe(false)
    expect(mismoDiaLocal('basura', '2026-06-03')).toBe(false)
  })
})

describe('findEventByTeamsAndDate', () => {
  const makeEv = (id, home, away, date) => ({
    id, date,
    competitions: [{
      competitors: [
        { homeAway: 'home', team: { displayName: home } },
        { homeAway: 'away', team: { displayName: away } },
      ],
    }],
  })

  it('match cuando ambos equipos y día coinciden', () => {
    const events = [
      makeEv('999', 'Philippines', 'Guam', '2026-06-03T11:30Z'),
      makeEv('888', 'Kenya', 'Uganda', '2026-06-03T12:00Z'),
    ]
    const ev = findEventByTeamsAndDate(events, 'Philippines', 'Guam', '2026-06-03T05:30')
    expect(ev?.id).toBe('999')
  })

  it('match con variaciones de acentos / mayúsculas', () => {
    const events = [makeEv('1', 'México', 'Estados Unidos', '2026-06-03T11:30Z')]
    expect(findEventByTeamsAndDate(events, 'mexico', 'ESTADOS UNIDOS', '2026-06-03T05:30')?.id).toBe('1')
  })

  it('NO match si solo coincide un equipo', () => {
    const events = [makeEv('1', 'Philippines', 'Vietnam', '2026-06-03T11:30Z')]
    expect(findEventByTeamsAndDate(events, 'Philippines', 'Guam', '2026-06-03T05:30')).toBeNull()
  })

  it('NO match si los equipos coinciden pero el día NO', () => {
    const events = [makeEv('1', 'Philippines', 'Guam', '2026-06-10T11:30Z')]
    expect(findEventByTeamsAndDate(events, 'Philippines', 'Guam', '2026-06-03T05:30')).toBeNull()
  })

  it('NO match si home/away están invertidos (orden importa)', () => {
    const events = [makeEv('1', 'Guam', 'Philippines', '2026-06-03T11:30Z')]
    expect(findEventByTeamsAndDate(events, 'Philippines', 'Guam', '2026-06-03T05:30')).toBeNull()
  })

  it('NO match si hay más de un candidato (ambiguo, evitamos falso positivo)', () => {
    const events = [
      makeEv('1', 'Philippines', 'Guam', '2026-06-03T11:30Z'),
      makeEv('2', 'Philippines', 'Guam', '2026-06-03T20:00Z'),
    ]
    expect(findEventByTeamsAndDate(events, 'Philippines', 'Guam', '2026-06-03T05:30')).toBeNull()
  })

  it('lista vacía o nula', () => {
    expect(findEventByTeamsAndDate([], 'A', 'B', '2026-06-03')).toBeNull()
    expect(findEventByTeamsAndDate(null, 'A', 'B', '2026-06-03')).toBeNull()
  })

  it('nombres de equipo faltantes', () => {
    const events = [makeEv('1', 'A', 'B', '2026-06-03T11:30Z')]
    expect(findEventByTeamsAndDate(events, '', 'B', '2026-06-03')).toBeNull()
    expect(findEventByTeamsAndDate(events, 'A', null, '2026-06-03')).toBeNull()
  })
})

describe('clasificarEstadoNoFinalESPN', () => {
  const evento = (name, state = 'post', completed = false) => ({
    status: { type: { name, state, completed } },
  })

  it('distingue una suspensión de una cancelación', () => {
    expect(clasificarEstadoNoFinalESPN(evento('STATUS_SUSPENDED'))).toBe('suspendido')
  })

  it.each([
    'STATUS_CANCELED',
    'STATUS_CANCELLED',
    'STATUS_POSTPONED',
    'STATUS_ABANDONED',
    'STATUS_FORFEIT',
  ])('clasifica %s como cancelado', name => {
    expect(clasificarEstadoNoFinalESPN(evento(name))).toBe('cancelado')
  })

  it('mantiene como pendiente un estado post no reconocido', () => {
    expect(clasificarEstadoNoFinalESPN(evento('STATUS_DELAYED'))).toBe('pendiente')
  })

  it('no clasifica partidos en vivo ni finales reales', () => {
    expect(clasificarEstadoNoFinalESPN(evento('STATUS_IN_PROGRESS', 'in', false))).toBeNull()
    expect(clasificarEstadoNoFinalESPN(evento('STATUS_FULL_TIME', 'post', true))).toBeNull()
  })
})

// Forma real de la respuesta de `summary?event=`: la cabecera trae el mismo
// estado y marcador que el scoreboard, solo que anidada bajo `header`.
const summaryEnVivo = {
  header: {
    id: '742331',
    competitions: [{
      id: '742331',
      date: '2026-09-16T01:00Z',
      status: {
        displayClock: "69'",
        type: { state: 'in', name: 'STATUS_IN_PROGRESS', completed: false, shortDetail: "69'" },
      },
      competitors: [
        { homeAway: 'home', score: '0', team: { id: '223', displayName: 'Puebla' } },
        { homeAway: 'away', score: '0', team: { id: '221', displayName: 'Toluca' } },
      ],
    }],
  },
}

describe('eventoDesdeSummary', () => {
  it('reempaca la ficha individual con la forma de evento del scoreboard', () => {
    const ev = eventoDesdeSummary(summaryEnVivo)
    expect(ev.id).toBe('742331')
    expect(ev.status.type.state).toBe('in')
    expect(ev.competitions[0].competitors).toHaveLength(2)
  })

  it('devuelve null si la respuesta no trae cabecera utilizable', () => {
    expect(eventoDesdeSummary(null)).toBe(null)
    expect(eventoDesdeSummary({})).toBe(null)
    expect(eventoDesdeSummary({ header: { competitions: [{}] } })).toBe(null)
  })
})

describe('marcadorDeEvento', () => {
  it('lee un 0-0 en vivo desde la ficha individual', () => {
    const { live } = marcadorDeEvento(eventoDesdeSummary(summaryEnVivo))
    expect(live.state).toBe('in')
    expect(live.local).toBe('0')
    expect(live.visitante).toBe('0')
    expect(live.clock).toBe("69'")
    expect(live.cancelado).toBeUndefined()
    expect(live.noFinal).toBe(false)
  })

  it('lee lo mismo desde un evento del scoreboard', () => {
    const ev = {
      id: '742331',
      status: { displayClock: "45'", type: { state: 'in', name: 'STATUS_HALFTIME', completed: false } },
      competitions: [{ competitors: [
        { homeAway: 'home', score: '1', team: { id: '223' } },
        { homeAway: 'away', score: '2', team: { id: '221' } },
      ] }],
    }
    const { live } = marcadorDeEvento(ev)
    expect(live.halftime).toBe(true)
    expect(live.local).toBe('1')
    expect(live.visitante).toBe('2')
  })

  it('marca cancelado sin inventar marcador', () => {
    const ev = {
      status: { type: { state: 'post', name: 'STATUS_POSTPONED', completed: false } },
      competitions: [{ competitors: [
        { homeAway: 'home', score: '0', team: {} },
        { homeAway: 'away', score: '0', team: {} },
      ] }],
    }
    const { live } = marcadorDeEvento(ev)
    expect(live.cancelado).toBe(true)
    expect(live.local).toBe('')
  })

  it('distingue un suspendido de un cancelado', () => {
    const ev = {
      status: { type: { state: 'post', name: 'STATUS_SUSPENDED', completed: false } },
      competitions: [{ competitors: [
        { homeAway: 'home', score: '1', team: {} },
        { homeAway: 'away', score: '0', team: {} },
      ] }],
    }
    const { live } = marcadorDeEvento(ev)
    expect(live.cancelado).toBeUndefined()
    expect(live.noFinal).toBe(true)
    expect(live.suspendido).toBe(true)
    expect(live.local).toBe('1')
  })

  it('detecta la tanda de penales por el detalle del status', () => {
    const ev = {
      status: { displayClock: "120'", type: { state: 'in', name: 'STATUS_IN_PROGRESS', completed: false, shortDetail: 'AET-pens' } },
      competitions: [{ competitors: [
        { homeAway: 'home', score: '1', shootoutScore: 3, team: {} },
        { homeAway: 'away', score: '1', shootoutScore: 2, team: {} },
      ] }],
    }
    const { tienePenales, live } = marcadorDeEvento(ev)
    expect(tienePenales).toBe(true)
    expect(live.penalesEnVivo).toBe(true)
    expect(live.localPen).toBe(3)
    expect(live.visitantePen).toBe(2)
  })
})

describe('clavesScoreboard', () => {
  it('usa días sueltos para rangos cortos (nunca rangos con guion)', () => {
    expect(clavesScoreboard(new Date(2026, 8, 15), new Date(2026, 8, 17))).toEqual(['20260915', '20260916', '20260917'])
  })

  it('usa meses (con un día de margen) para rangos largos', () => {
    expect(clavesScoreboard(new Date(2026, 8, 16), new Date(2026, 10, 15))).toEqual(['202609', '202610', '202611'])
    expect(clavesScoreboard(new Date(2026, 9, 1), new Date(2026, 9, 10))).toEqual(['202609', '202610'])
  })

  it('devuelve vacío si el rango está invertido', () => {
    expect(clavesScoreboard(new Date(2026, 8, 20), new Date(2026, 8, 10))).toEqual([])
  })
})

describe('unirEventos', () => {
  it('quita duplicados por id y ordena por fecha', () => {
    const r = unirEventos([
      [{ id: '2', date: '2026-10-02T01:00Z' }, { id: '1', date: '2026-09-30T01:00Z' }],
      [{ id: 2, date: '2026-10-02T01:00Z' }],
    ])
    expect(r.map(e => e.id)).toEqual(['1', '2'])
  })
})

describe('fetchEventosScoreboard', () => {
  it('pide una URL por clave y junta los eventos', async () => {
    const urls = []
    const fetchImpl = async url => {
      urls.push(url)
      return { ok: true, json: async () => ({ events: [{ id: url.slice(-8), date: '2026-09-16T00:00Z' }] }) }
    }
    const r = await fetchEventosScoreboard('mex.1', new Date(2026, 8, 15), new Date(2026, 8, 16), { fetchImpl })
    expect(urls.every(u => !/dates=\d+-\d+/.test(u))).toBe(true)
    expect(r).toHaveLength(2)
  })

  it('lanza error si ESPN responde mal', async () => {
    const fetchImpl = async () => ({ ok: false, status: 400 })
    await expect(fetchEventosScoreboard('mex.1', new Date(2026, 8, 15), new Date(2026, 8, 15), { fetchImpl })).rejects.toThrow('ESPN 400')
  })
})

describe('tablas de posiciones de ESPN', () => {
  const equipo = (displayName, puntos) => ({
    team: { displayName },
    stats: [
      { name: 'points', value: puntos },
      { name: 'gamesPlayed', value: 0 },
      { name: 'pointDifferential', displayValue: '+2', value: 2 },
    ],
  })

  it('extrae grupos anidados y selecciona el que corresponde al primer partido', async () => {
    const datos = {
      name: 'Torneo',
      children: [{ name: 'Fase de grupos', children: [
        { name: 'Group A', standings: { entries: [equipo('Canadá', 3)] } },
        { name: 'Group B', standings: { entries: [equipo('México', 0), equipo('Japón', 1)] } },
      ] }],
    }
    const tabla = await fetchTablaESPN('fixture.cup', {
      fetchImpl: async url => {
        expect(url).toContain('/fixture.cup/standings')
        return { ok: true, json: async () => datos }
      },
    })
    expect(tabla.grupos.map(g => g.nombre)).toEqual(['Grupo A', 'Grupo B'])
    expect(indiceGrupoESPN(tabla.grupos, [{ local: 'mexico', visitante: 'Japón' }])).toBe(1)
    expect(tabla.grupos[1].equipos[0]).toMatchObject({ jugados: 0, puntos: 0, diferencia: '+2' })
  })

  it('acepta una tabla general en la raíz y torneos sin tabla', async () => {
    const fetchImpl = async () => ({
      ok: true,
      json: async () => ({ name: 'Liga', standings: { entries: [equipo('Local', 3)] } }),
    })
    const tabla = await fetchTablaESPN('fixture.1', { fetchImpl })
    expect(tabla.grupos[0].equipos[0].nombre).toBe('Local')
    await expect(fetchTablaESPN('fixture.cup', { fetchImpl: async () => ({ status: 404 }) }))
      .resolves.toEqual({ nombre: '', grupos: [] })
  })
})
