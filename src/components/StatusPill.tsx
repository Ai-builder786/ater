// Semantic status pill: icon + text label (never color-only), matching the
// ATERS v2.0 design system. `tone` maps to the existing index.css status
// classes (red/amber/blue/green/gray).
type StatusPillProps = {
  status: string
  tone?: 'red' | 'amber' | 'blue' | 'green' | 'gray'
  label?: string
  className?: string
}

const TONE_BY_STATUS: Record<string, string> = {
  NEW: 'amber',
  DISPATCHED: 'blue',
  EN_ROUTE: 'blue',
  ON_SCENE: 'amber',
  TRANSPORTING: 'blue',
  COMPLETED: 'green',
  CANCELLED: 'gray',
  AVAILABLE: 'green',
  ASSIGNED: 'blue',
  BUSY: 'red',
  OFFLINE: 'gray',
  MAINTENANCE: 'red',
  Available: 'green',
  Limited: 'amber',
  'Full / Diverting': 'red',
  Offline: 'gray',
  submitted: 'amber',
  validated: 'amber',
  awaiting_dispatch: 'amber',
  assigned: 'blue',
  accepted: 'blue',
  en_route: 'blue',
  arrived: 'amber',
  handover: 'blue',
  closed: 'green',
  cancelled: 'gray'
}

const ICON_BY_STATUS: Record<string, string> = {
  NEW: 'clock',
  DISPATCHED: 'ambulance',
  EN_ROUTE: 'ambulance',
  ON_SCENE: 'pin',
  TRANSPORTING: 'ambulance',
  COMPLETED: 'check',
  CANCELLED: 'alert',
  AVAILABLE: 'ambulance',
  ASSIGNED: 'ambulance',
  BUSY: 'ambulance',
  OFFLINE: 'alert',
  MAINTENANCE: 'alert',
  Available: 'hospital',
  Limited: 'hospital',
  'Full / Diverting': 'alert',
  Offline: 'alert'
}

export function StatusPill({
  status,
  tone: toneProp,
  label,
  className
}: StatusPillProps) {
  const tone = toneProp || (TONE_BY_STATUS[status] || 'gray')
  const text = label || status.replace(/_/g, ' ')
  return (
    <span
      className={`status status-${status
        .toLowerCase()
        .replace(/ /g, '_')} ${className || ''}`}
      style={{ textTransform: 'none' }}
    >
      <span
        style={{
          width: '5px',
          height: '5px',
          borderRadius: '50%',
          background: 'currentColor',
          display: 'inline-block',
          marginRight: '6px'
        }}
      />
      {text}
    </span>
  )
}
