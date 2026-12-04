export default function Navigation({ sections, activePage, onSelect }) {
  return (
    <nav className="app-navigation" aria-label="Maintenance Assistant sections">
      {sections.map((section) => (
        <button
          key={section.id}
          type="button"
          className={`app-nav-item ${activePage === section.id ? 'is-active' : ''}`}
          aria-current={activePage === section.id ? 'page' : undefined}
          onClick={() => onSelect(section.id)}
        >
          <span className="app-nav-icon" aria-hidden="true">{section.icon}</span>
          <span>{section.label}</span>
        </button>
      ))}
    </nav>
  )
}
