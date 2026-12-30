// ATERS v2.0+ state machines and role constants (enforced server-side).
//
// Incident lifecycle (per product spec):
//   NEW -> DISPATCHED -> EN_ROUTE -> ON_SCENE -> TRANSPORTING -> COMPLETED
// Exits:
//   NEW | DISPATCHED | EN_ROUTE -> CANCELLED        (user w/ PIN or dispatcher)
//   DISPATCHED | EN_ROUTE -> NEW (needs_reassign=1)  (driver exception / dispatcher reassignment)
export const INCIDENT_STATUSES = [
  'NEW', 'DISPATCHED', 'EN_ROUTE', 'ON_SCENE', 'TRANSPORTING', 'COMPLETED', 'CANCELLED'
]
export const INCIDENT_LABELS = {
  NEW: 'New', DISPATCHED: 'Dispatched', EN_ROUTE: 'En Route',
  ON_SCENE: 'On Scene', TRANSPORTING: 'Transporting',
  COMPLETED: 'Completed', CANCELLED: 'Cancelled'
}
// from -> allowed to[]
export const INCIDENT_TRANSITIONS = {
  NEW: ['DISPATCHED', 'CANCELLED'],
  DISPATCHED: ['EN_ROUTE', 'CANCELLED', 'NEW'],
  EN_ROUTE: ['ON_SCENE', 'CANCELLED', 'NEW'],
  ON_SCENE: ['TRANSPORTING'],
  TRANSPORTING: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
}
// Transitions from DISPATCHED/EN_ROUTE back to NEW require needs_reassign=1
export const REASSIGN_TRANSITIONS = new Set(['DISPATCHED', 'EN_ROUTE'])
// Who may cancel an incident (by role) while in a cancellable state
export const CANCELLABLE_STATUSES = new Set(['NEW', 'DISPATCHED', 'EN_ROUTE'])

// Ambulance lifecycle:
//   OFFLINE <-> AVAILABLE -> ASSIGNED -> BUSY -> AVAILABLE (or MAINTENANCE)
export const AMBULANCE_STATUSES = ['OFFLINE', 'AVAILABLE', 'ASSIGNED', 'BUSY', 'MAINTENANCE']
export const AMBULANCE_LABELS = {
  OFFLINE: 'Offline', AVAILABLE: 'Available', ASSIGNED: 'Assigned',
  BUSY: 'Busy', MAINTENANCE: 'Maintenance'
}
export const AMBULANCE_TRANSITIONS = {
  OFFLINE: ['AVAILABLE', 'MAINTENANCE'],
  AVAILABLE: ['ASSIGNED', 'OFFLINE', 'MAINTENANCE'],
  ASSIGNED: ['BUSY', 'AVAILABLE', 'OFFLINE', 'MAINTENANCE'],
  BUSY: ['AVAILABLE', 'OFFLINE', 'MAINTENANCE'],
  MAINTENANCE: ['AVAILABLE', 'OFFLINE'],
}

export const ROLES = ['admin', 'dispatcher', 'driver', 'hospital']
export const VEHICLE_TYPES = ['BLS', 'ALS', 'PTV']

// Severity levels used across public intake + dispatch queue
export const SEVERITIES = ['critical', 'high', 'medium']
export const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2 }

// Cancellation PIN length
export const CANCEL_PIN_LENGTH = 6
