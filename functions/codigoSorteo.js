export const ALFABETO_CODIGO_SORTEO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const LONGITUD_CODIGO_SORTEO = 6

const patron = new RegExp(`^LIG-?([${ALFABETO_CODIGO_SORTEO}]{${LONGITUD_CODIGO_SORTEO}})$`)

export function normalizarCodigoSorteo(codigo) {
  const coincidencia = patron.exec(String(codigo ?? '').trim().toUpperCase())
  return coincidencia ? `LIG-${coincidencia[1]}` : ''
}

export function codigoReservadoParaSorteo(codigo) {
  const actual = String(codigo ?? '').trim().toUpperCase()
  return actual !== '' && actual === normalizarCodigoSorteo(actual)
}
