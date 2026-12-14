// Campos del reparto de cuotas de una temporada. Los comparten el panel de
// quinielas y la página de temporadas del organizador.
export function PorcentajeTemporadaInput({ id, value, onChange }) {
  return (
    <div className="admin-season-field">
      <label htmlFor={id} className="admin-new-field-label">Cuotas para la temporada</label>
      <div className="admin-season-percentage">
        <input id={id} type="number" min="0" max="99" step="1" value={value}
          aria-describedby={`${id}-reparto`} onChange={e => onChange(e.target.value)} />
        <span aria-hidden="true">%</span>
      </div>
    </div>
  )
}

export function RepartoTemporada({ id, value }) {
  const porcentaje = Number(value)
  const valido = value !== '' && Number.isInteger(porcentaje) && porcentaje >= 0 && porcentaje <= 99
  return (
    <p className="admin-season-split" id={`${id}-reparto`}>
      {valido ? (
        <>
          <span><strong>{100 - porcentaje}%</strong> para la jornada</span>
          <span><strong>{porcentaje}%</strong> para la temporada</span>
        </>
      ) : 'Escribe un porcentaje entero entre 0 y 99.'}
    </p>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function validarPorcentajeTemporada(valor) {
  const porcentaje = Number(valor)
  if (valor === '' || !Number.isInteger(porcentaje) || porcentaje < 0 || porcentaje > 99) {
    throw Object.assign(new Error('Porcentaje inválido'), { code: 'app/temporada-porcentaje' })
  }
  return porcentaje
}
