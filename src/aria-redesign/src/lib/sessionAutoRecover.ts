import { useEffect, useRef } from 'react'

/** Recuperación AUTOMÁTICA (auditoría FASE 2.6): con fault activo y
 *  sessionAutoRecover habilitado, dispara onRecover tras el intervalo
 *  configurado. Se monta una sola vez desde MainWindow. Módulo lib para
 *  respetar react-refresh (los archivos de componentes solo exportan
 *  componentes). */
export function useSessionAutoRecover(options: {
  fault: unknown
  autoRecover: boolean
  intervalSeconds: number
  onRecover: () => void
}) {
  const { fault, autoRecover, intervalSeconds, onRecover } = options
  const recoverRef = useRef(onRecover)
  useEffect(() => {
    recoverRef.current = onRecover
  }, [onRecover])
  useEffect(() => {
    if (!fault || !autoRecover) return
    const delay = Math.max(5, Math.min(600, intervalSeconds || 30)) * 1000
    const timer = setTimeout(() => recoverRef.current(), delay)
    return () => clearTimeout(timer)
  }, [fault, autoRecover, intervalSeconds])
}
