import { projectIconOf, projectTint } from '../lib/projectLook';

/** A project's icon in its color: the type's icon and color unless a manager chose others. */
export default function ProjectIcon({ project, size = 16, className = '' }) {
  const Icon = projectIconOf(project);
  const tint = projectTint(project);
  return (
    <span className={`side-icon ${tint.className} ${className}`} style={tint.style}>
      <Icon size={size} />
    </span>
  );
}
