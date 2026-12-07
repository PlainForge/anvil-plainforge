import { ChevronLeft } from 'lucide-react';
import { useNavigate } from 'react-router';

/**
 * Top bar of a content view. `back` is a path; when omitted, the back button
 * only appears on mobile and returns to the navigation screen.
 */
export default function ViewHeader({ back, backLabel = 'Back', icon, title, subtitle, actions, children }) {
  const navigate = useNavigate();
  return (
    <header className="view-header">
      <div className="view-header-row">
        <button
          className={`btn-icon back-btn ${back ? '' : 'mobile-only'}`}
          onClick={() => navigate(back || '/')}
          aria-label={backLabel}
          data-tip={backLabel}
        >
          <ChevronLeft size={20} />
        </button>
        {icon && <span className="view-icon">{icon}</span>}
        <div className="view-titles">
          <h1>{title}</h1>
          {subtitle && <p className="view-subtitle">{subtitle}</p>}
        </div>
        {actions && <div className="view-actions">{actions}</div>}
      </div>
      {children}
    </header>
  );
}
