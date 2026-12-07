import { motion } from 'motion/react';
import { useId } from 'react';

export default function Segmented({ options, value, onChange, disabled = false, size = 'md' }) {
  const id = useId();
  return (
    <div className={`segmented seg-${size} ${disabled ? 'is-disabled' : ''}`} role="radiogroup">
      {options.map((o) => {
        const Icon = o.icon;
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            className={`seg-option ${active ? 'active' : ''}`}
            data-tip={o.tip}
            onClick={() => !disabled && onChange(o.value)}
            disabled={disabled}
          >
            {active && <motion.span layoutId={`seg-${id}`} className="seg-pill" transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
            <span className="seg-label">
              {Icon && <Icon size={15} />}
              <span className="seg-text">{o.label}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
