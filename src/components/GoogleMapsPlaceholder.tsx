// Placeholder container for the live Google Maps tracking layer, wired in by
// PR 4 (feat/google-maps-live-tracking-and-render). Kept as a clean empty slot
// so PR 4 drops in the @vis.gl/react-google-maps component directly here.
type GoogleMapsPlaceholderProps = {
  title?: string
  subtitle?: string
  className?: string
}

function GoogleMapsPlaceholder({
  title = 'Live tracking map',
  subtitle = 'Google Maps integration arrives in PR 4',
  className
}: GoogleMapsPlaceholderProps) {
  return (
    <div className={`map-placeholder ${className || ''}`}>
      <div className="map-water" />
      <div className="map-grid-lines" />
      <div className="map-placeholder-content">
        <span className="map-placeholder-badge">PENDING · PR 4</span>
        <h3>{title}</h3>
        <p>{subtitle}</p>
      </div>
    </div>
  )
}

export default GoogleMapsPlaceholder

