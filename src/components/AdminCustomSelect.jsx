import { useEffect, useRef, useState } from 'react'

export function AdminCustomSelect({ id, value, onChange, opciones, disabled = false, placeholder = 'Selecciona una opción…' }) {
  const [abierto, setAbierto] = useState(false)
  const rootRef = useRef(null)
  const triggerRef = useRef(null)
  const seleccionado = opciones.find(opcion => opcion.value === value)
  const visible = abierto && !disabled

  useEffect(() => {
    if (!visible) return
    const cerrarFuera = event => {
      if (!rootRef.current?.contains(event.target)) setAbierto(false)
    }
    document.addEventListener('pointerdown', cerrarFuera)
    const root = rootRef.current
    const opcion = root?.querySelector('[aria-selected="true"]:not(:disabled)') ?? root?.querySelector('[role="option"]:not(:disabled)')
    opcion?.focus()
    return () => document.removeEventListener('pointerdown', cerrarFuera)
  }, [visible])

  const cerrar = () => {
    setAbierto(false)
    triggerRef.current?.focus()
  }

  const onMenuKeyDown = event => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      cerrar()
      return
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const disponibles = [...event.currentTarget.querySelectorAll('button:not(:disabled)')]
    const indice = disponibles.indexOf(document.activeElement)
    const delta = event.key === 'ArrowDown' ? 1 : -1
    const destino = event.key === 'Home' ? 0 : event.key === 'End' ? disponibles.length - 1
      : Math.max(0, Math.min(disponibles.length - 1, indice + delta))
    disponibles[destino]?.focus()
  }

  return (
    <div className={`admin-custom-select${visible ? ' is-open' : ''}`} ref={rootRef}
      // Safari no enfoca los botones al tocarlos: el foco sale "a ninguna parte"
      // (relatedTarget null) justo antes del clic y cerrar aquí perdería la
      // opción tocada. Los toques fuera del menú ya los cierra `cerrarFuera`.
      onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setAbierto(false) }}>
      <button id={id} ref={triggerRef} type="button" disabled={disabled}
        className={`admin-custom-select-trigger${!seleccionado ? ' is-placeholder' : ''}`}
        aria-haspopup="listbox" aria-expanded={visible} aria-controls={`${id}-options`}
        onClick={() => setAbierto(valor => !valor)}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setAbierto(true)
          }
          if (event.key === 'Escape') setAbierto(false)
        }}>
        <span>{seleccionado?.label ?? placeholder}</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      <div id={`${id}-options`} className="admin-custom-select-menu" role="listbox" aria-labelledby={id}
        inert={!visible} onKeyDown={onMenuKeyDown}>
        {opciones.map(opcion => (
          <button key={opcion.value} type="button" role="option" disabled={opcion.disabled}
            aria-selected={opcion.value === seleccionado?.value}
            className={`admin-custom-select-option${opcion.nueva ? ' is-new' : ''}`}
            onClick={() => { onChange(opcion.value); cerrar() }}>
            <span>{opcion.nueva ? '+ ' : ''}{opcion.label}</span>
            {opcion.value === seleccionado?.value && (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m20 6-11 11-5-5" /></svg>
            )}
          </button>
        ))}
      </div>
    </div>
  )
}
