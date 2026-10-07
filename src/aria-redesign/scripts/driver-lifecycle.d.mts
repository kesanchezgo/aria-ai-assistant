export function isPortFree(port: number, host?: string): Promise<boolean>
export interface LaunchRaceResult {
  outcome: 'cdp-ready' | 'spawn-error' | 'exited-early' | 'deadline'
  timers: {
    pollInterval: ReturnType<typeof setInterval> | null
    checkInterval: ReturnType<typeof setInterval> | null
    deadlineTimer: ReturnType<typeof setTimeout> | null
  }
}
export interface LaunchRaceDeps {
  pollCdp: () => Promise<boolean>
  childSpawnError: () => Error | null
  childExited: () => boolean
  deadlineMs: number
  pollIntervalMs?: number
  checkIntervalMs?: number
}
export function launchRace(deps: LaunchRaceDeps): Promise<LaunchRaceResult>
export function evalBargeIn(micRms: number, threshold: number, isKivaSpeaking: boolean, bargeInArmed: boolean): { fire: boolean; armed: boolean }
